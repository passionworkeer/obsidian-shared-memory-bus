
/**
 * Shared memory MCP helpers backed by the local .ai-memory store.
 *
 * Callable as:
 *   Node.js module: import { memory_search } from "./ops/mcp/mcp-memory-tools.js"
 *   CLI:            node ops/mcp/mcp-memory-tools.js <boot|search|query|write> [args]
 *
 * CLI output is always JSON.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveStoreRoot as canonicalResolveStoreRoot } from "../../bus/store-root.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Per-field cap applied at both write (validateFact) and read (buildBootContext)
// so the two stay in sync. Exported so other modules (e.g. callers of
// readJsonl for non-boot purposes) can apply the same bound.
const MAX_FACT_FIELD_CHARS = 2000;

// Hard cap on the assembled boot-context string. Legacy JSONL may contain
// huge records; the boot prompt must stay bounded regardless of source size.
const MAX_BOOT_CONTEXT_CHARS = 32 * 1024;

async function loadHelper(relativeParts) {
  const candidates = [
    path.join(__dirname, "..", "..", ...relativeParts),
    path.join(__dirname, "..", ...relativeParts),
    path.join(__dirname, ...relativeParts),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate));
      return mod.default || mod;
    }
  }
  return null;
}

function loadBm25Helper() {
  return loadHelper(["bus", "bm25.js"]);
}

// Cache the canonical resolver at call-time so tests can override process.env
// before the first call.
let _storeRootResolver = null;
async function getStoreRootResolver() {
  if (!_storeRootResolver) _storeRootResolver = canonicalResolveStoreRoot;
  return _storeRootResolver;
}

// Resolve store root lazily so tests can override process.env before the first call.
async function resolveStoreRoot() {
  const resolve = await getStoreRootResolver();
  return resolve();
}

function getProjectsRoot(storeRoot) {
  return path.join(storeRoot, "projects");
}

function getContextPath(storeRoot) {
  return path.join(storeRoot, "CONTEXT.md");
}

let _bm25Helper = null;
async function getBm25Search() {
  if (!_bm25Helper) _bm25Helper = await loadBm25Helper();
  if (typeof _bm25Helper?.search !== "function") throw new Error("BM25 search helper unavailable");
  return _bm25Helper.search;
}

const VALID_SCOPES = new Set(["user", "project", "feedback", "reference"]);
const VALID_TYPES = new Set(["bugfix", "feature", "refactor", "discovery", "docs", "chore", "note"]);

function sha256(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

// Defense-in-depth against path traversal: a caller-supplied project key is
// joined into `${projectsRoot}/${key}.jsonl`. Reject anything containing a
// path separator or consisting only of dot-segments so the key can never
// escape projectsRoot. safeRealpathWithin remains the final backstop, but
// this fails fast and does not rely on filesystem validation. Legitimate
// keys (CJK, hyphens, underscores) are unaffected.
function sanitizeProjectKey(raw) {
  if (!raw || /[/\\]/.test(raw)) return "";
  if (raw === "." || raw === "..") return "";
  return raw;
}

function detectProjectKey({ project = "", cwd = "" } = {}) {
  if (typeof project === "string" && project.trim()) {
    const key = sanitizeProjectKey(project.trim());
    if (key) return key;
  }
  if (typeof cwd === "string" && cwd.trim()) {
    const normalized = cwd.replace(/[/\\]+$/, "");
    const leaf = path.basename(normalized);
    if (leaf) {
      return leaf;
    }
  }
  return "default";
}

async function* readJsonl(jsonlPath) {
  let file;
  try {
    file = await fs.promises.open(jsonlPath, "r");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  try {
    for await (const line of file.readLines()) {
      if (!line) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        // Another client can still be appending the final line.
        continue;
      }
      if (record && typeof record === "object" && !Array.isArray(record)) yield record;
    }
  } finally {
    await file.close();
  }
}

function requestedLimit(value) {
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new Error("top_k must be a non-negative integer");
  }
  return limit;
}

async function readProjectFacts(projectKey, { limit = 20, storeRoot } = {}) {
  if (limit === 0) return [];
  const jsonlPath = path.join(getProjectsRoot(storeRoot), `${projectKey}.jsonl`);
  // Keep just the latest usable records. Never reverse a copy of the full log.
  const recent = [];
  let next = 0;
  for await (const record of readJsonl(jsonlPath)) {
    if (record.extraction_failed) continue;
    recent[next] = record;
    next = (next + 1) % limit;
  }
  return recent.slice(next).concat(recent.slice(0, next)).reverse();
}

// Sanitize a single fact value before splicing it into the boot prompt.
// Whitelist + per-field truncate + backtick-fence strip prevents prompt
// injection from legacy or attacker-written JSONL records. We TRUNCATE,
// not reject, so oversized legacy records never break boot.
function sanitizeBootField(raw) {
  const str = String(raw == null ? "" : raw);
  return str.replace(/```/g, "").slice(0, MAX_FACT_FIELD_CHARS);
}

function buildBootContext(globalMd, facts, projectKey) {
  const lines = ["# Memory Context", "", "## Global", sanitizeBootField(globalMd || "(no global.md yet)")];

  lines.push("");
  // projectKey is derived locally (detectProjectKey), not attacker-controlled,
  // but String() it defensively anyway.
  lines.push(`## Project: ${String(projectKey || "")}`);
  if (!facts || facts.length === 0) {
    lines.push("(no project facts yet)");
    return lines.join("\n");
  }

  for (const fact of facts) {
    if (!fact || typeof fact !== "object") continue;
    // Whitelist: only t, content (or facts[0] fallback), decisions. Any other
    // field name an attacker wrote into the JSONL is dropped.
    const date = sanitizeBootField(String(fact.t || "")).slice(0, 10) || "?";
    let content;
    if (typeof fact.content === "string" && fact.content.length > 0) {
      content = sanitizeBootField(fact.content);
    } else if (Array.isArray(fact.facts) && fact.facts.length > 0) {
      content = sanitizeBootField(fact.facts[0]);
    } else {
      content = "(empty)";
    }
    lines.push(`- [${date}] ${content}`);
    if (Array.isArray(fact.decisions)) {
      for (const decision of fact.decisions) {
        if (decision == null) continue;
        lines.push(`  -> ${sanitizeBootField(decision)}`);
      }
    }
  }

  let assembled = lines.join("\n");
  // Total cap: bound the assembled boot prompt regardless of how many facts or
  // how large each was. Truncate-not-reject keeps boot alive on legacy data.
  if (assembled.length > MAX_BOOT_CONTEXT_CHARS) {
    assembled = `${assembled.slice(0, MAX_BOOT_CONTEXT_CHARS)}\n[... truncated: boot context exceeds ${MAX_BOOT_CONTEXT_CHARS} chars]`;
  }
  return assembled;
}

async function collectSearchDocuments(projectKey, storeRoot) {
  const projectsRoot = getProjectsRoot(storeRoot);
  let targets;
  if (projectKey) {
    targets = [`${projectKey}.jsonl`];
  } else {
    try {
      const entries = await fs.promises.readdir(projectsRoot, { withFileTypes: true });
      targets = entries.filter(entry => entry.isFile() && entry.name.endsWith(".jsonl"))
        .map(entry => entry.name).sort();
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  const docs = [];
  for (const name of targets) {
    const project = path.basename(name, ".jsonl");
    for await (const record of readJsonl(path.join(projectsRoot, name))) {
      if (record.id == null || record.id === "" || record.extraction_failed) continue;
      const content = typeof record.content === "string" ? record.content : "";
      const facts = Array.isArray(record.facts) ? record.facts : [];
      const decisions = Array.isArray(record.decisions) ? record.decisions : [];
      const text = [content, ...facts, ...decisions].filter(Boolean)
        .map(value => typeof value === "string" ? value : JSON.stringify(value)).join(" ");
      // BM25 returns an opaque ID. Use the row index so duplicate external
      // IDs cannot select another project's record or require a second scan.
      docs.push({
        id: String(docs.length),
        text,
        record: {
          id: String(record.id),
          project: record.project || project,
          date: String(record.t || "").slice(0, 10) || null,
          content,
          facts,
          decisions,
          session_type: record.session_type || "note",
        },
      });
    }
  }
  return docs;
}

function validateFact(fact) {
  if (!fact || typeof fact !== "object") return "fact must be an object";
  if (!fact.content || typeof fact.content !== "string") return "fact.content (string) is required";
  if (fact.content.length > MAX_FACT_FIELD_CHARS) return `fact.content must be under ${MAX_FACT_FIELD_CHARS} characters`;
  if (fact.scope && !VALID_SCOPES.has(fact.scope)) return `fact.scope must be one of ${Array.from(VALID_SCOPES).join(", ")}`;
  if (fact.session_type && !VALID_TYPES.has(fact.session_type)) return `fact.session_type must be one of ${Array.from(VALID_TYPES).join(", ")}`;
  if (fact.confidence != null && (typeof fact.confidence !== "number" || fact.confidence < 0 || fact.confidence > 1)) {
    return "fact.confidence must be between 0 and 1";
  }
  // Per-array-element length caps prevent unbounded write amplification from
  // a single mcp_write call.
  for (const field of ["facts", "decisions", "entities"]) {
    const arr = fact[field];
    if (arr !== undefined) {
      if (!Array.isArray(arr)) return `fact.${field} must be an array`;
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        if (typeof item === "string") {
          if (item.length > MAX_FACT_FIELD_CHARS) return `fact.${field}[${i}] must be under ${MAX_FACT_FIELD_CHARS} characters`;
        } else if (item && typeof item === "object") {
          const serialized = JSON.stringify(item);
          if (serialized && serialized.length > MAX_FACT_FIELD_CHARS) {
            return `fact.${field}[${i}] serialized form must be under ${MAX_FACT_FIELD_CHARS} characters`;
          }
        }
      }
    }
  }
  return null;
}

async function memory_boot({ agent_id: _agentId, project = "", cwd = "", top_k = 20 } = {}) {
  const storeRoot = await resolveStoreRoot();
  const projectKey = detectProjectKey({ project, cwd });
  const globalPath = path.join(storeRoot, "global.md");
  const globalMd = fs.existsSync(globalPath) ? fs.readFileSync(globalPath, "utf8").trim() : "";
  const facts = await readProjectFacts(projectKey, { limit: requestedLimit(top_k), storeRoot });

  return {
    source: "memory_boot",
    store_root: storeRoot,
    default_store_root: path.join(os.homedir(), ".ai-memory"),
    project: projectKey,
    context_md: getContextPath(storeRoot),
    global_exists: fs.existsSync(globalPath),
    context_md_exists: fs.existsSync(getContextPath(storeRoot)),
    fact_count: facts.length,
    facts,
    context: buildBootContext(globalMd, facts, projectKey),
  };
}

async function memory_search({ query = "", project = "", cwd = "", top_k = 10 } = {}) {
  if (!query || !String(query).trim()) {
    return { query: "", project: detectProjectKey({ project, cwd }), results: [], total_docs: 0, error: "query is required" };
  }

  const storeRoot = await resolveStoreRoot();
  const projectKey = project || cwd ? detectProjectKey({ project, cwd }) : "";
  const topK = requestedLimit(top_k);
  const docs = await collectSearchDocuments(projectKey, storeRoot);
  if (docs.length === 0) {
    return { query, project: projectKey || null, results: [], total_docs: 0 };
  }

  const bm25Fn = await getBm25Search();
  const hits = bm25Fn(docs, String(query), { topK });
  const results = hits.map(({ id, score }) => ({
    ...docs[id].record,
    score: Math.round(score * 1000) / 1000,
  }));

  return {
    query,
    project: projectKey || null,
    total_docs: docs.length,
    results,
  };
}

async function memory_query({ query = "", depth = "compact", project = "", cwd = "", top_k = 10 } = {}) {
  const searchResult = await memory_search({ query, project, cwd, top_k });
  if (searchResult.error) {
    return {
      query,
      depth,
      project_key: detectProjectKey({ project, cwd }),
      results: [],
      error: searchResult.error,
    };
  }

  const compact = String(depth || "compact") !== "full";
  return {
    query,
    depth: compact ? "compact" : "full",
    project_key: detectProjectKey({ project, cwd }),
    results: searchResult.results.map((result) => {
      if (!compact) {
        return {
          ...result,
          content_hash: sha256(result.content),
        };
      }
      const summary = result.content.length > 200 ? `${result.content.slice(0, 200)}...` : result.content;
      return {
        id: result.id,
        timestamp: result.date,
        project: result.project,
        title: result.content.slice(0, 120).trim(),
        summary,
      };
    }),
  };
}

async function memory_write({ project = "", cwd = "", facts = [] } = {}) {
  if (!Array.isArray(facts) || facts.length === 0) {
    return { ok: false, error: "facts[] is required" };
  }
  // Hard cap on batch size — prevents amplification attacks where a single
  // mcp_write call appends gigabytes to the JSONL file.
  if (facts.length > 1000) {
    return { ok: false, error: `facts[] batch size ${facts.length} exceeds cap of 1000` };
  }

  for (const fact of facts) {
    const error = validateFact(fact);
    if (error) {
      return { ok: false, error };
    }
  }

  const storeRoot = await resolveStoreRoot();
  const projectKey = detectProjectKey({ project, cwd });
  const projectsRoot = getProjectsRoot(storeRoot);
  const jsonlPath = path.join(projectsRoot, `${projectKey}.jsonl`);

  const atomicMod = await loadHelper(["ops", "inbox", "inbox-atomic-write.js"]);
  if (!atomicMod || typeof atomicMod.appendLineAtomic !== "function") {
    return { ok: false, error: "appendLineAtomic helper unavailable" };
  }

  const written = [];
  for (const fact of facts) {
    const record = {
      id: `rec_${crypto.randomUUID()}`,
      session_id: fact.session_id || `manual_${crypto.randomUUID()}`,
      project: projectKey,
      scope: fact.scope || "project",
      content: fact.content,
      confidence: fact.confidence ?? 0.9,
      facts: Array.isArray(fact.facts) ? fact.facts : [],
      decisions: Array.isArray(fact.decisions) ? fact.decisions : [],
      entities: Array.isArray(fact.entities) ? fact.entities : [],
      session_type: fact.session_type || "note",
      extraction_failed: false,
      write_mode: "manual",
      t: new Date().toISOString(),
    };
    atomicMod.appendLineAtomic(jsonlPath, record, { createDir: true, safeRoot: projectsRoot });
    written.push(record.id);
  }

  return {
    ok: true,
    project: projectKey,
    path: jsonlPath,
    written,
  };
}

export { memory_boot, memory_search, memory_query, memory_write, MAX_FACT_FIELD_CHARS };

function parseArgs(args) {
  const options = Object.create(null);
  const positional = [];
  for (const arg of args) {
    const separator = arg.indexOf("=");
    if (separator < 0) positional.push(arg);
    else options[arg.slice(0, separator).trim()] = arg.slice(separator + 1).trim();
  }
  return { options, positional };
}

async function runCli() {
  try {
    const cmd = process.argv[2];
    const { options, positional } = parseArgs(process.argv.slice(3));
    const params = {
      project: options.project || options.p,
      cwd: options.cwd || "",
      query: options.query || options.q || positional[0] || "",
      top_k: options.top_k ?? options.topK,
    };
    let result;
    switch (cmd) {
      case "boot":
        result = await memory_boot({ ...params, cwd: params.cwd || positional[0] || process.cwd() });
        break;
      case "search":
        result = await memory_search(params);
        break;
      case "query":
        result = await memory_query({ ...params, depth: options.depth || options.d || "compact" });
        break;
      case "write":
        result = await memory_write({
          ...params,
          cwd: params.cwd || process.cwd(),
          facts: options.facts ? JSON.parse(options.facts) : [],
        });
        break;
      default:
        throw new Error(`Unknown command: ${cmd || "(none)"}. Use: boot | search | query | write`);
    }
    if (result.error) throw new Error(result.error);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: error.message }, null, 2)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
