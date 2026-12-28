# yt · Carry project decisions between AI clients

[中文](README.md) · [Troubleshooting](SUPPORT.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)

Suppose you just agreed in an editor that a service should use its offline cache. When you switch to a terminal assistant, how can it find that decision? yt records facts by project and lets clients retrieve them through local MCP endpoints. Obsidian can display generated Markdown. You can run the first experiment without a vault, model account or running server.

## Follow one record across four processes

Use Bash and a recent Node.js 22.x or later with built-in `node:sqlite` support.

```bash
git clone https://github.com/passionworkeer/obsidian-shared-memory-bus.git
cd obsidian-shared-memory-bus
npm ci
```

Run this block at the repository root. The subshell keeps the store override out of your normal environment. The sample directory remains available for inspection.

```bash
(
  set -e
  export AI_MEMORY_STORE="$(mktemp -d)"
  test -n "$AI_MEMORY_STORE"
  echo "$AI_MEMORY_STORE"
  node ops/mcp/mcp-memory-tools.js write project=demo 'facts=[{"content":"service_mode=offline"}]'
  node ops/mcp/mcp-memory-tools.js boot project=demo
  node ops/mcp/mcp-memory-tools.js search project=demo query=offline
  node ops/mcp/mcp-memory-tools.js query project=demo query=service_mode=offline depth=full
)
```

| Step | What to check |
| --- | --- |
| Write | Save `written[0]` and look for `projects/demo.jsonl` under the printed path |
| Boot | A fresh process should return the same ID in `facts[0].id` |
| Search and query | Check both `results[0].id` values against the original ID |

Invalid arguments produce JSON on stderr and a nonzero exit code. This CLI uses JavaScript BM25. When both `project` and `cwd` are absent, CLI writes and boots use the current directory name. Searches and queries span projects. Use `project=default` to find older CLI writes. These defaults are specific to this CLI. A successful round trip here says nothing about MCP ingestion or the Python retrieval worker.

## Connect two clients

Use Python 3.10+ in an isolated environment for the fetch and time utilities. Some administration scripts also require PowerShell 7. Check that the ports below are free or use an isolated environment. The launcher can adopt matching processes that still use an earlier store. Before startup, `node bin.js doctor` can flag occupied ports or missing prerequisites such as a vault or PowerShell.

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install mcp-server-fetch mcp-server-time
export AI_MEMORY_PYTHON="$(command -v python)"
export AI_MEMORY_STORE="$(mktemp -d)"
test -n "$AI_MEMORY_STORE" && echo "$AI_MEMORY_STORE" && npm start
```

In another terminal run `curl -fsS http://127.0.0.1:9338/healthz`. In split mode expect `serverId` to be `memory-retrieval` and `initialized` to be true. Check for `memory-mgmt` on 9341 too. Verify you own both processes before writing.

1. Connect a trusted writer to `http://127.0.0.1:9341/mcp`. Call `memory_write` with `{"project":"demo","facts":[{"content":"cache_policy=offline"}]}`.
2. Connect a reader to `http://127.0.0.1:9338/mcp`. Call `memory_search` with `{"project":"demo","query":"offline"}`. Match the record ID from the write.
3. The writer updates both `structured/shared-inbox.jsonl` and the project file. MCP tools `memory_boot`, `memory_search` and `memory_query` reuse the lightweight CLI readers.

| Service | Port | Use |
| --- | ---: | --- |
| memory-retrieval | 9338 | Search and status |
| memory-bridge | 9339 | Cross-tool memory bridge |
| memory-dream | 9340 | Background consolidation and rebuilds |
| memory-mgmt | 9341 | Index, embedding and graph management |
| fetch / time | 9332 / 9333 | Web requests and time utilities |

The default is `split`. With `AI_MEMORY_SERVER_MODE=monolithic` the four memory services share port 9338. Both utilities stay separate. Changing `AI_MEMORY_BASE_PORT` from 9330 to 10000 moves retrieval to 10008. The [manifest](shared-mcp/manifest.json) also lists optional services outside the default startup set. Docker support is experimental.

### Preview client changes

```bash
node setup-mcp.js --help
node setup-mcp.js --target=cursor --dry-run
```

Check the generated addresses against the running service mode. Back up the client configuration before removing `--dry-run`. The helper can configure Claude Desktop, Cursor, Kiro, Windsurf, Cline, Roo Code and Goose. Qoder gets manual hints if its unverified configuration path is absent. An existing file can be modified. Configure Claude Code, Codex, Copilot and OpenCode separately.

## Locate and protect the store

1. In the launcher environment run `node --input-type=module -e 'import {resolveStoreRoot} from "./bus/store-root.js"; console.log(resolveStoreRoot())'` to check the resolved path. Explicit `AI_MEMORY_STORE` or its alias `AI_MEMORY_STORE_ROOT` takes priority.
2. For Obsidian, check `AI_MEMORY_OBSIDIAN_VAULT` and the vault's `00-System/ai-memory`. Other fallback locations include `AI_MEMORY_ROOT` and `.ai-memory` under the home directory.
3. Stop writers before backing up the entire store. Check known IDs on a copy. Generated Markdown alone omits structured data.

The MCP pipeline combines structured records, Python hybrid retrieval and derived views. The [five tiers](docs/MEMORY-TIERING.md) distinguish working events, session knowledge, project facts, shared knowledge and archives. Vector search excludes archives. A project filter does not enforce user isolation.

Hash embeddings are local. A remote `AI_MEMORY_EMBED_BACKEND` may send text to the provider. Keep keys in the environment and review the [configuration example](.env.example). The Python worker uses `AI_MEMORY_PY_METRICS_PORT` (default 9091). For older dashboards, update the histogram bucket label to a number such as `0.1`. The `memory_search_latency_seconds` sum tracks elapsed seconds and the count tracks valid observations.

## Explore the implementation

- Ranking changes span [JavaScript BM25](bus/bm25.js) and [Python retrieval](retrieval/). Follow the [data flow](docs/architecture/DATA-FLOW.md).
- Client integrations start with [service boundaries](docs/architecture/SERVER-SPLIT.md), the [API reference](docs/guides/API_REFERENCE.md) and [architecture](docs/ARCHITECTURE.md).
- For failures, use the [support checklist](SUPPORT.md) and [troubleshooting guide](docs/guides/TROUBLESHOOTING.md). Before submitting a change, check the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md).
