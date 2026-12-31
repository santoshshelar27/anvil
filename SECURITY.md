# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report issues privately using GitHub Security Advisories (Private Vulnerability Reporting)
on this repository:

https://github.com/santoshshelar27/anvil/security/advisories/new

Include a description of the issue, reproduction steps (using synthetic/fake data only), and the
affected version or commit.

## Installation Note

Always install and run the **compiled binary** (`bun run build` → `dist/anvil`), not `bun link` or
`bun src/index.ts`. The compiled binary is built with:

- `--no-compile-autoload-bunfig`
- `--no-compile-autoload-dotenv`

These flags prevent Bun from executing a repository's `bunfig.toml` preload scripts or loading a
repository's `.env` file when Anvil starts inside an untrusted directory. They do not protect
running directly from source via `bun`.

## Security Model & Known Limits

- **Untrusted project configs:** `./.anvil/config.toml` cannot set `permissions.mode`,
  `permissions.allow`, `permissions.sandbox`, `provider.base_url`, `provider.kind`,
  `provider.api_key`, `[[hook]]`, `[mcp.servers.*]`, or `[telemetry]`.
- **`HARD_DENY` is a guardrail, not a sandbox:** Shell command regex checks are best-effort. Use
  `--sandbox workspace` on macOS (Apple Seatbelt) when running untrusted commands. Linux and native
  Windows OS sandboxing are not yet implemented.
- **System prompt instructions:** Repository files such as `AGENTS.md`, `CLAUDE.md`, `TASKS.md`,
  and skill descriptions are still loaded into context. Treat untrusted repositories carefully.
- **Redaction is best-effort:** Session logs (`~/.anvil/sessions/`) are owner-only (`0600`) and
  redact common secret shapes plus the active `api_key`, but should still be treated as sensitive.
