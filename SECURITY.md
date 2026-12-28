# Security policy

Security fixes target `main`. Older tags receive best-effort attention. Include the affected commit and installation method when reporting a problem.

## Disclose privately

Use **Security → Report a vulnerability** on GitHub if available. Otherwise request a private channel without disclosing technical details. Keep sensitive reports out of issues, PRs, screenshots and public logs. In private, describe the trust boundary, expected and observed behavior, minimum synthetic reproduction and any known mitigation. Omit real vaults, API keys, cookies and raw transcripts.

If a credential was exposed, revoke it at the provider first. Stop affected writers and disconnect clients while preserving a restricted copy of relevant evidence. Editing a Markdown view does not erase other copies in JSONL, indexes, backups or client history.

## Boundaries to check

- **Local access.** Keep `AI_MEMORY_BIND_HOST=127.0.0.1`. Treat local clients as trusted callers. Host-header checks do not authenticate a user. Do not expose the ports to a LAN. For containers check the host-side mapping.
- **Ports.** Fetch and time use 9332 and 9333. Split memory uses 9338–9341, monolithic memory uses 9338. Check the shifted range after changing `AI_MEMORY_BASE_PORT`. Protect the separate Python metrics endpoint too.
- **Stores.** Project filters organize retrieval. Separate untrusted users at the OS and storage levels. Restrict access to the vault, store, derived views, logs and backups.
- **Providers.** Hash embeddings run locally. A remote embedding service can receive text. Review client and provider policies before enabling one. Pass secrets through the environment.
- **Contributions.** Use disposable stores and synthetic records. Keep secrets away from fork builds. Review pinned dependencies, generated packages and staged files for sensitive content. Verify loopback binding and integration tests before publishing a tag that matches the package version.
