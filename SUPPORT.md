# Diagnose a local memory problem

Start with the [isolated example](README.en.md) or [中文示例](README.md). Use synthetic data. Keep the first failing command and exit code. If an issue might disclose data across a trust boundary, switch to [private security reporting](SECURITY.md).

| Symptom | Narrow it down | What to do next |
| --- | --- | --- |
| CLI writes, then boot returns nothing | Compare the printed store directory and explicit project in both shells | Run all four example commands together. Check older records under `project=default` |
| CLI works but a client cannot find its record | Identify which writer produced the record | Test a write and read through the same MCP deployment. The lightweight readers share project files, while MCP writes also create structured records |
| Server reports an occupied port | Compare the expected server ID and mode with the service you own | Leave unrelated processes alone. Pick an unused base range and update clients together |
| Fetch or time fails to start | Check `command -v python` in the activated launcher shell | Run `python -c "import mcp_server_fetch, mcp_server_time"` with the selected interpreter |
| One client works, another fails | Compare the complete URLs, including `/mcp` | Preview setup with `node setup-mcp.js --target=cursor --dry-run` for Cursor. Restart the affected client after review |
| Missing notes after moving a vault | Compare the resolved paths using the command below | Stop writers, preserve both directories and inspect copies before rebuilding |

In each launcher shell at the repository root run `node --input-type=module -e 'import {resolveStoreRoot} from "./bus/store-root.js"; console.log(resolveStoreRoot())'`.

For an ordinary [issue](https://github.com/passionworkeer/obsidian-shared-memory-bus/issues), include the commit, OS, runtime versions, service mode, synthetic steps and first sanitized error. Replace user names, absolute paths, client IDs and record content. Never upload a store or full doctor output. See the [extended guide](docs/guides/TROUBLESHOOTING.md) for service-specific checks.
