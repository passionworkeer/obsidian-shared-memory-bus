# yt · 让多个 AI 客户端接着同一份项目记录工作

[English](README.en.md) · [排障](SUPPORT.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT](LICENSE)

在编辑器里确认了“离线模式使用本地缓存”，换到另一个终端时，怎样让助手找到这条决定？用 yt 把事实按项目记录下来，再让需要它的客户端通过 MCP 检索。你可以检查数据落在哪里，也可以用 Obsidian 阅读生成的 Markdown。只做命令行实验时，无需安装 Obsidian 或连接模型。

**先选一个入口。** 想确认数据能否跨进程读取，先做下面的离线实验。想在两个客户端间共享记忆，继续启动服务并分别接入。CLI 与 MCP 可以共用项目文件。MCP 写入还会保存结构化记录。

## 先写入一条可核对的事实

需要 Node.js 22+，建议使用更新的 22.x 补丁版本以支持内置的 `node:sqlite`。下文命令在 Bash 中执行。

```bash
git clone https://github.com/passionworkeer/obsidian-shared-memory-bus.git
cd obsidian-shared-memory-bus
npm ci
```

在仓库根目录整段复制。子 shell 退出后不会改变你日常使用的存储配置。样例目录会保留，便于检查。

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

| 观察点 | 怎样判断成功 |
| --- | --- |
| 写入 | 记下返回的 `written[0]`。临时目录内出现 `projects/demo.jsonl` |
| 新进程启动 | `boot` 的 `facts[0].id` 与写入 ID 一致 |
| 关键词和完整查询 | 两次 `results[0].id` 都指向同一条记录 |

如果参数无效，CLI 会向标准错误写 JSON 并返回非零退出码。上面的命令使用 JavaScript BM25。省略 `project` 和 `cwd` 时，CLI 的 `write`、`boot` 默认使用当前目录名，`search`、`query` 会跨项目查询。旧数据可尝试 `project=default`。这些约定只适用于此 CLI，不能推断 MCP 已经导入样例。

## 把两个客户端接到同一组服务

准备 Python 3.10+。在独立 Python 环境中安装 fetch 和 time 对应的包。部分安装与运维脚本还需要 PowerShell 7。首次试用前确认下表端口空闲，或在独立环境运行。启动器会复用匹配的已有进程，新设置的临时目录不会改变已有进程的存储位置。启动前可用 `node bin.js doctor` 预检环境和端口，缺少 vault 或 PowerShell 等也可能触发提示。

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install mcp-server-fetch mcp-server-time
export AI_MEMORY_PYTHON="$(command -v python)"
export AI_MEMORY_STORE="$(mktemp -d)"
test -n "$AI_MEMORY_STORE" && echo "$AI_MEMORY_STORE" && npm start
```

保持进程运行，在另一终端执行 `curl -fsS http://127.0.0.1:9338/healthz`。默认拆分模式下检查 `serverId` 为 `memory-retrieval` 且 `initialized` 为真，写端也应在 9341 返回 `memory-mgmt`。确认服务归属后再操作。

1. 给可信写入客户端接入 `http://127.0.0.1:9341/mcp`，调用 `memory_write`，参数为 `{"project":"demo","facts":[{"content":"cache_policy=offline"}]}`。
2. 给读取客户端接入 `http://127.0.0.1:9338/mcp`，调用 `memory_search`，参数为 `{"project":"demo","query":"offline"}`。核对第一步的记录 ID。
3. 写端同时更新 `structured/shared-inbox.jsonl` 和项目文件。MCP 的 `memory_boot`、`memory_search`、`memory_query` 复用 CLI 的轻量读取逻辑。

| 服务 | 默认端口 | 何时需要 |
| --- | ---: | --- |
| memory-retrieval | 9338 | 检索和状态查询 |
| memory-bridge | 9339 | 跨工具记忆桥接 |
| memory-dream | 9340 | 异步整理与重建 |
| memory-mgmt | 9341 | 索引、向量和知识图谱管理 |
| fetch / time | 9332 / 9333 | 网页抓取和时区工具 |

默认模式为 `split`。设置 `AI_MEMORY_SERVER_MODE=monolithic` 时四个记忆服务合并为 9338 上的单一服务。两个工具服务保持独立。`AI_MEMORY_BASE_PORT` 默认 9330，改为 10000 后检索端口为 10008。其它可选服务见 [manifest](shared-mcp/manifest.json)，不要假设它们都随 `npm start` 启动。Docker 入口仍属实验性。

### 写客户端配置前先看差异

```bash
node setup-mcp.js --help
node setup-mcp.js --target=cursor --dry-run
```

核对生成的地址和服务模式，备份客户端原配置，确认后再去掉 `--dry-run`。可写入的目标包括 Claude Desktop、Cursor、Kiro、Windsurf、Cline、Roo Code 和 Goose。Qoder 的配置路径未经确认，文件不存在时仅提示，已有文件可能被修改。Claude Code、Codex、Copilot、OpenCode 等需自行接入。

## 找到自己的数据

1. 在启动服务的同一环境中运行 `node --input-type=module -e 'import {resolveStoreRoot} from "./bus/store-root.js"; console.log(resolveStoreRoot())'` 核对路径。显式的 `AI_MEMORY_STORE` 或兼容别名 `AI_MEMORY_STORE_ROOT` 优先。
2. 使用 Obsidian 时检查 `AI_MEMORY_OBSIDIAN_VAULT` 和 vault 下的 `00-System/ai-memory`。后续回退位置包括 `AI_MEMORY_ROOT` 和用户目录下的 `.ai-memory`。
3. 迁移前停止写入并备份完整存储，在副本上抽查已知记录。只复制派生 Markdown 会丢失结构化数据。

MCP 路径包含结构化记录、Python 混合检索和派生视图。[五层记忆模型](docs/MEMORY-TIERING.md) 区分工作事件、会话经验、项目事实、跨项目知识和归档。归档内容不参与向量检索。项目名只限定查询范围，不提供用户隔离。

默认 hash 向量在本地计算。切换 `AI_MEMORY_EMBED_BACKEND` 到远程提供方时，文本可能离开本机。密钥通过环境传入，详见 [配置示例](.env.example)。Python 检索进程的监控端口由 `AI_MEMORY_PY_METRICS_PORT` 控制，默认 9091。更新旧仪表盘时，`memory_search_latency_seconds` 的桶标签使用数值 `0.1`，`_sum` 为累计秒数，`_count` 为有效样本数。

## 按问题读代码

- 想改检索排序，先看 [JavaScript BM25](bus/bm25.js) 与 [Python 检索目录](retrieval/)，再读[数据流](docs/architecture/DATA-FLOW.md)。
- 想接客户端，先读[服务拆分](docs/architecture/SERVER-SPLIT.md)、[接口参考](docs/guides/API_REFERENCE.md)和[架构说明](docs/ARCHITECTURE.md)。
- 想复现故障，先看[排障步骤](SUPPORT.md)和[详细排障手册](docs/guides/TROUBLESHOOTING.md)。提交前按[贡献指南](CONTRIBUTING.md)选测试，并遵守[社区行为准则](CODE_OF_CONDUCT.md)。
