# Contributing to yt

A useful change starts with one observable outcome. For example, write a synthetic fact from one process, boot another in the same project and compare record IDs. Include a second project if the change affects filtering. Keep broad formatting, dependency upgrades and runtime changes separate.

## Choose a path

- **Setup question** — try [the support checklist](SUPPORT.md). Include the first failing step and a sanitized error.
- **Bug** — reduce it to one failing command in a disposable store. Give the last known good version if available.
- **New integration** — describe the client, transport and permission boundary. Show how a user previews and undoes any configuration change.
- **Sensitive report** — follow [SECURITY.md](SECURITY.md) before sharing details.

Fork the repository, clone your fork and check the [branch policy](DEVELOPMENT.md) before opening a PR. Use a feature branch from develop for ordinary work where available. Stable changes go through a release or hotfix PR. Check the base branch in the GitHub comparison. Keep the [community rules](CODE_OF_CONDUCT.md) in mind during review.

## Prepare a disposable workspace

Use a current Node.js 22.x or newer, Python 3.10+ and, for PowerShell operations, PowerShell 7. From the repository root in Bash, start a fresh shell without a real vault or provider credentials.

```bash
npm ci
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pytest
export AI_MEMORY_STORE="$(mktemp -d)"
test -n "$AI_MEMORY_STORE" && node --input-type=module -e 'import {resolveStoreRoot} from "./bus/store-root.js"; console.log(resolveStoreRoot())'
```

Confirm the store path before writing. Use a separate OS account or container for tests that touch user configuration. Never point a test at a running personal MCP instance. See the [README](README.en.md) for Python utility packages and client setup.

## Test the boundary you changed

| Area | Start here | Show in review |
| --- | --- | --- |
| CLI / docs | Run the offline example in both READMEs | One ID survives all four calls, examples agree |
| Ranking | `npm test` and `npm run test:py` | Ordering for ties, empty input and non-ASCII terms |
| Shared data types | `npm run test:cross` | Equivalent JS and Python results on the same fixture |
| MCP | `npm run check:services`, `npm run test:integration`, `npm run test:e2e` | Server ID, mode, readiness and a real tool call |
| Concurrent writes | `npm run test:concurrent` | Record counts and isolation between projects |
| Layout and installer | `pwsh -NoProfile -File ./scripts/validate-layout.ps1` | Platform, preview and rollback steps |

For a broader pass run each command separately from an isolated environment. The combined suite does not replace a live MCP check.

```bash
npm run lint
npm run check:services
npm run test:all
PYTHONPATH="$PWD/retrieval" npm run test:cross
npm run test:py
npm run test:full -- --verbose
```

A skipped probe is a gap. State which services and operating systems actually ran. For a performance claim, include corpus size, cache state, number of repeats and comparable baseline measurements.

## Before requesting review

Inspect the staged diff and run `git diff --cached --check`. Give the PR a short conventional title such as `docs: explain how to compare record IDs`. Describe the failure, behavior after the change and any migration or rollback. For changes to defaults, check old data and new installs. Keep Chinese and English instructions aligned. Remove private paths and raw memory from output, including screenshots. Attach commands, exit codes and uncovered cases. Wait for review before merging.
