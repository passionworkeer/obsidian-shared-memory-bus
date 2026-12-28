import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../../ops/mcp/mcp-memory-tools.js", import.meta.url));

function run(t) {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), "memory-cli-"));
  t.after(() => fs.rmSync(store, { recursive: true, force: true }));
  const invoke = (...args) => {
    const child = spawnSync(process.execPath, [cli, ...args], {
      encoding: "utf8",
      cwd: store,
      env: { ...process.env, AI_MEMORY_STORE: store },
      timeout: 15000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  return { store, invoke };
}

test("CLI saves and recalls a Unicode fact containing = across separate processes", (t) => {
  const { invoke } = run(t);
  const content = "项目 language=中文 ratio=one=two";
  const project = "project=工具";
  const write = invoke("write", project, "facts=" + JSON.stringify([{ content }]));
  assert.equal(write.ok, true);
  assert.equal(write.written.length, 1);
  const boot = invoke("boot", project);
  assert.equal(boot.facts[0].id, write.written[0]);
  assert.equal(boot.facts[0].content, content);
  const search = invoke("search", project, "query=language=中文");
  assert.equal(search.query, "language=中文");
  assert.equal(search.results[0].content, content);
  const query = invoke("query", project, "q=中文", "d=full");
  assert.equal(query.results[0].id, write.written[0]);
  assert.equal(query.results[0].content, content);
});

test("CLI boot and write agree on the current directory without hiding the legacy default project", (t) => {
  const { invoke, store } = run(t);
  const legacy = invoke("write", "project=default", 'facts=[{"content":"legacy globe"}]');
  const current = invoke("write", 'facts=[{"content":"current globe"}]');
  assert.equal(current.project, path.basename(store));
  assert.equal(invoke("boot").facts[0].id, current.written[0]);
  assert.equal(invoke("boot", "project=default").facts[0].id, legacy.written[0]);
  for (const command of ["search", "query"]) {
    assert.deepEqual(
      invoke(command, "q=globe").results.map(row => row.id).sort(),
      [legacy.written[0], current.written[0]].sort(),
    );
  }
});

test("CLI reports validation and JSON parse errors as nonzero exits", (t) => {
  const { store } = run(t);
  for (const args of [
    ["search"], ["write", "facts=[]"], ["write", "facts=["],
    ["search", "q=demo", "top_k=-1"], ["boot", "top_k=2.5"],
  ]) {
    const child = spawnSync(process.execPath, [cli, ...args], {
      encoding: "utf8",
      env: { ...process.env, AI_MEMORY_STORE: store },
      timeout: 15000,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.ok(JSON.parse(child.stderr).error);
  }
});

test("cross-project search returns the matched row even with duplicate legacy IDs", (t) => {
  const { invoke, store } = run(t);
  const dir = path.join(store, "projects");
  fs.mkdirSync(dir);
  for (const [project, content] of [["alpha", "orange globe"], ["beta", "pear globe"]]) {
    const row = JSON.stringify({ id: "same", content });
    fs.writeFileSync(path.join(dir, project + ".jsonl"), row + "\n", "utf8");
  }
  const one = invoke("search", "q=orange");
  assert.equal(one.total_docs, 2);
  assert.equal(one.results.length, 1);
  assert.equal(one.results[0].id, "same");
  assert.equal(one.results[0].project, "alpha");
  assert.equal(one.results[0].content, "orange globe");
  const both = invoke("search", "q=globe");
  assert.deepEqual(both.results.map(r => r.project).sort(), ["alpha", "beta"]);
  assert.equal(invoke("search", "q=globe", "top_k=1").results.length, 1);
});

test("project boot keeps only the latest usable records in reverse order", (t) => {
  const { store, invoke } = run(t);
  const dir = path.join(store, "projects");
  fs.mkdirSync(dir);
  const rows = Array.from({ length: 11 }, (_, i) => JSON.stringify({ id: String(i), content: "line " + i }));
  rows.splice(8, 0, "not JSON", "", "null", "true");
  rows.push('{"extraction_failed":true}', '{"unfinished":');
  fs.writeFileSync(path.join(dir, "notes.jsonl"), rows.join("\r\n"));
  const boot = invoke("boot", "project=notes", "top_k=3");
  assert.deepEqual(boot.facts.map(row => row.id), ["10", "9", "8"]);
  const search = invoke("search", "project=notes", "q=line");
  assert.equal(search.total_docs, 11);
  assert.deepEqual(invoke("boot", "project=notes", "top_k=0").facts, []);
});
