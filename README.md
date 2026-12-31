# Anvil

**An agentic coding tool that lives in your terminal.** Understands your codebase, reads and edits
files, runs shell commands, and connects to any OpenAI-compatible server, local model, or Anthropic
API — with **zero runtime dependencies**, local-first session logs, and explicit permission gates.

[![CI](https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml/badge.svg)](https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](#license)
[![Bun](https://img.shields.io/badge/bun-%E2%89%A51.0-black.svg)](https://bun.sh)
[![MCP](https://img.shields.io/badge/MCP-stdio%20client-purple.svg)](#mcp-servers)

![Anvil terminal UI](./anvil-ui.png)

> **Install the compiled binary (`dist/anvil`), not `bun link` or `bun src/index.ts`.**
> `bun run build` compiles with `--no-compile-autoload-bunfig --no-compile-autoload-dotenv` so a
> cloned repository's `bunfig.toml` or `.env` cannot run code or inject environment variables at
> startup. Running from source (`bun link` / `bun src/index.ts`) does **not** get that protection.

---

## Get Started

Requires [Bun](https://bun.sh) 1.0 or newer.

### macOS & Linux

```bash
# 1. Install Bun (if not already installed)
curl -fsSL https://bun.sh/install | bash

# 2. Clone & build Anvil
git clone https://github.com/santoshshelar27/anvil.git
cd anvil
bun install
bun run build          # compiles self-contained binary to dist/anvil
bun link               # optional: makes `anvil` available globally
```

### Windows (WSL2 — Recommended)

WSL2 gives you a real Linux terminal inside Windows, so shells, path rules, timeouts, and process
cleanup all work cleanly. **Use WSL2 on office/production machines.**

1. Open **PowerShell as Administrator** and install WSL2 (one time; reboot if prompted):
   ```powershell
   wsl --install
   ```
2. Open the **Ubuntu** terminal from the Start menu and run:
   ```bash
   curl -fsSL https://bun.sh/install | bash
   source ~/.bashrc

   git clone https://github.com/santoshshelar27/anvil.git
   cd anvil
   bun install
   bun run build
   bun link             # optional: run `anvil` from any repo
   ```
3. Your Windows project folders are accessible inside WSL2 at `/mnt/c/Users/<you>/...` (for best
   speed, keep repos inside the WSL filesystem such as `~/code/`).

### Windows (Native — Best-Effort Fallback)

If your office IT policy blocks WSL2, Anvil can run natively on Windows using **Git Bash**
(preferred) or **PowerShell** (fallback), overridable via `ANVIL_SHELL`.

```powershell
# 1. Install Bun
powershell -c "irm bun.sh/install.ps1 | iex"

# 2. Clone & run from source (binary build on Windows is unverified)
git clone https://github.com/santoshshelar27/anvil.git
cd anvil
bun install
bun src/index.ts --help
```

See [Platform Support](#platform-support) for the exact Windows test gaps before using native
Windows on sensitive work.

---

## Configure Once (No `.env` Inside Your Repos)

Anvil reads provider settings from your **environment** (or `~/.anvil/config.toml`), so you can run
`anvil` inside any project folder without dropping API keys into company repositories.

### macOS / Linux / WSL2

Create an owner-only file at `~/.anvil.env`:

```bash
cat <<'EOF' > ~/.anvil.env
ANVIL_BASE_URL=http://127.0.0.1:8000/v1
ANVIL_API_KEY=your-key-here
ANVIL_MODEL=your-model-id
EOF
chmod 600 ~/.anvil.env
```

Load it in `~/.zshrc` (macOS) or `~/.bashrc` (Linux / WSL2):

```bash
set -a && source ~/.anvil.env && set +a
```

Then run from any repo:

```bash
cd /path/to/your-project
anvil --mode default
```

### Native Windows (PowerShell)

Set user-level environment variables once (persists across terminals):

```powershell
[Environment]::SetEnvironmentVariable("ANVIL_BASE_URL", "http://127.0.0.1:8000/v1", "User")
[Environment]::SetEnvironmentVariable("ANVIL_API_KEY", "your-key-here", "User")
[Environment]::SetEnvironmentVariable("ANVIL_MODEL", "your-model-id", "User")
```

Open a new terminal and run:

```powershell
cd C:\path\to\your-project
bun C:\path\to\anvil\src\index.ts --mode default
```

### Provider Auto-Detection

When `--model` / `ANVIL_BASE_URL` are not explicitly set, Anvil checks in this order:

1. `SPLASH_BASE_URL` (+ `SPLASH_API_KEY`) — local OpenAI-compatible Splash server
2. `ANTHROPIC_API_KEY` — Anthropic API
3. `OPENAI_API_KEY` — OpenAI API

`ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` are intentionally ignored so Anvil never silently
inherits another CLI tool's endpoint.

### Config File Precedence

1. **CLI flags** (highest priority)
2. **Environment variables** (`ANVIL_*`)
3. **Project config** (`./.anvil/config.toml`)
4. **Global config** (`~/.anvil/config.toml`)

See [`config.example.toml`](./config.example.toml) for all options, including `provider.small_model`
for cheaper background compaction summaries. **Never put real API keys in a TOML file.**

---

## Usage

```bash
anvil                              # interactive REPL in current repo
anvil code                         # same as above (explicit launch alias)
anvil code /path/to/repo           # start REPL inside a specific repo
anvil "explain src/index.ts"       # headless one-shot
anvil -p "fix the failing test"    # explicit headless mode
echo "summarize changes" | anvil -p
```

### Common Workflows

```bash
# Safe interactive work (recommended for office/work repos)
anvil --mode default

# macOS OS-level sandbox for bash commands (no network, workspace-only writes)
anvil --sandbox workspace

# Resume your most recent session
anvil -c

# One-shot JSON output for scripts & CI
anvil -p "list exported functions" --output-format json

# Print version
anvil --version
```

### CLI Flags

| Flag | Env var | Description |
|---|---|---|
| `-p, --print` | — | Headless one-shot mode |
| `--model <id>` | `ANVIL_MODEL` | Model identifier |
| `--base-url <url>` | `ANVIL_BASE_URL` | Provider base URL |
| `--api-key <key>` | `ANVIL_API_KEY` | Provider API key |
| `--kind <openai\|anthropic>` | — | API protocol |
| `--mode <m>` | `ANVIL_MODE` | `default` \| `accept-edits` \| `plan` \| `full-auto` |
| `--max-turns <n>` | `ANVIL_MAX_TURNS` | Tool-turn budget per run |
| `--sandbox <s>` | `ANVIL_SANDBOX` | `off` \| `workspace` (macOS Seatbelt, `bash` only) |
| `--output-format <t>` | — | `text` \| `json` (headless mode) |
| `-c, --continue` | — | Resume the most recent session |
| `--session <id>` | — | Resume a specific session |
| `--quiet` | — | Suppress streaming output |
| `--telemetry` | `ANVIL_TELEMETRY` | Opt-in local spans + coarse counter upload |
| `--telemetry-url <u>` | `ANVIL_TELEMETRY_URL` | `http(s)` endpoint for opt-in counters |

### REPL Commands

| Command | Purpose |
|---|---|
| `/help` | Show available commands |
| `/mode <m>` | Switch permission mode (`default`, `accept-edits`, `plan`, `full-auto`) |
| `/model [id]` | Show or switch the active model |
| `/allow <pattern>` | Allow a tool pattern for the current session (e.g. `bash(git *)`) |
| `/permissions` | Inspect active mode and allow/deny rules |
| `/stats` | Show token usage, cost estimate, and turn stats |
| `/session` | Print the active session ID and log path |
| `/export [path]` | Export the current session as readable Markdown |
| `/mcp` | List tools registered from MCP servers |
| `/agents` | List available subagents |
| `/clear` | Clear conversation context |
| `/exit` | Exit Anvil |

Custom commands: any `*.md` file in `~/.anvil/commands/` or `./.anvil/commands/` becomes a `/name`
command; `$ARGUMENTS` is replaced with whatever you type after it.

---

## Security & Permissions

Anvil uses layered defenses designed for daily developer work:

### Permission Modes

| Mode | Reads | File Writes/Edits | Shell / MCP (`exec`) | Recommended for |
|---|---|---|---|---|
| `default` | Allow | **Ask** | **Ask** | **Office / production repos** |
| `accept-edits` | Allow | Allow (workspace only) | **Ask** | Trusted personal repos |
| `plan` | Allow | **Deny** | **Ask** | Exploration & code review |
| `full-auto` | Allow | Allow | Allow | Isolated throwaway evals only |

`deny` rules always win over `allow`, and `allow` wins over mode. On `default` mode, answering
"always" remembers the pattern for that session only.

### Built-In Protections

- **Hard-deny guardrail (`bash`):** Best-effort guardrail (not OS-level protection) that blocks
  common destructive patterns such as `rm -rf /`, `rm -r -f /`, `rm -rf /*`, `mkfs`, raw `dd`,
  fork bombs, power commands, `chmod 777 /`, force pushes (including `+ref`), and package/release
  publishing — even in `full-auto`. Use `--sandbox workspace` on macOS for OS-level isolation.
- **Protected-path guards (`read`, `write`, `edit`, `apply_patch`, `grep`, `glob`, `ls`):** Blocks
  `.env`, `.anvil.env`, `.git/`, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`, `~/.config/gcloud`,
  `~/.azure`, `~/.anvil/`, and OS system paths. Reading or listing outside the workspace requires
  approval.
- **Fail-closed workspace containment:** `escapesWorkspace()` checks symlinks (including dangling
  symlinks and loops) with `lstatSync` and fails closed if a path cannot be resolved.
- **Credential isolation:** Child processes (`bash`, hooks, and MCP servers) strip known provider
  keys and credential-shaped env vars (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`,
  `SECRET_ACCESS_KEY`, `AUTH_TOKEN`).
- **Allow-rule chaining guard:** `bash(...)` allow patterns never auto-approve commands containing
  `;`, `&`, `|`, `$(`, backticks, `>`, or newlines.
- **Project-config hardening:** Hooks, MCP servers, `permissions.sandbox`, `permissions.mode`,
  `permissions.allow`, `provider.base_url`, `provider.kind`, `provider.api_key`, and `[telemetry]`
  load **only** from `~/.anvil/config.toml` — a project's `./.anvil/config.toml` cannot weaken
  permissions or redirect your API key. Global agents, skills, and commands take precedence over
  same-named project entries.
- **Session security:** Session logs are owner-only (`0700` dir / `0600` files), session IDs are
  validated against path traversal, and write-time redaction masks common token shapes (`sk-…`,
  `sk_live_…`, `gh[pousr]_…`, `github_pat_…`, `glpat-…`, `AKIA…`, `xox…`, `AIza…`, `hf_…`,
  `npm_…`, JWTs, and PEM private keys) plus the active `api_key`. *(Redaction is shape-based, not
  exhaustive — treat session logs as sensitive.)*

### OS-Level Sandboxing (macOS Only, Opt-In)

```bash
anvil --sandbox workspace "run the test suite"
```

On macOS, `--sandbox workspace` wraps every `bash` command in Apple Seatbelt (`sandbox-exec`):
- **All outbound network access is denied** (DNS, TCP, UDP, HTTP).
- **Writes are restricted to the workspace** plus `TMPDIR`, `/tmp`, and `/var/folders` (required
  for compilers and `git`). Everything else is read-only.

If a command is blocked by Seatbelt, Anvil reports the failure and offers to re-run it unsandboxed.
*(Note: Linux `bubblewrap` and Windows OS sandboxing are not yet implemented.)*

---

## Tools & Extensibility

### Built-In Tools

| Tool | Kind | Description |
|---|---|---|
| `read` | read | Read files with 1-based line numbers, offset/limit, binary guard, 10MB cap |
| `write` | write | Create/overwrite files (existing files must be read first; auto-creates dirs) |
| `edit` | write | Exact string replace (CRLF-tolerant, uniqueness check, `$`-literal) |
| `apply_patch` | write | Atomic multi-file patch (all hunks match or nothing is written) |
| `bash` | exec | Shell execution with timeout (120s default), hard-deny list, background jobs |
| `bash_output` | read | List or tail output from background shell tasks |
| `glob` / `grep` / `ls` | read | Fast file discovery and regex search (skips `.git`, `node_modules`, etc.) |
| `todo` | read | In-memory task checklist |
| `task` | exec | Delegate to an isolated subagent (loaded from `~/.anvil/agents/` or `./.anvil/agents/`) |
| `skill` | read | Progressive-disclosure `SKILL.md` loader (description in prompt, body read on demand) |

### Hooks

Configure `[[hook]]` entries in **`~/.anvil/config.toml`** on `preToolUse`, `postToolUse`,
`onCompact`, `sessionStart`, and `sessionEnd`.
- JSON payload arrives on stdin.
- `preToolUse` is **fail-closed**: exit `2` denies with stderr as the reason; crashes/timeouts
  also deny. Exit `0` with `{"args": {...}}` rewrites arguments (re-validated).
- Other events fail open with a warning.

### MCP Servers

Configure `[mcp.servers.<name>]` in **`~/.anvil/config.toml`** (stdio transport, tools only).
Registered tools appear as `mcp__<server>__<tool>` with kind `exec` (gated by the permission
engine). Every request has a 60s timeout, and server processes terminate on exit.

### Context Compaction & Sessions

- Sessions persist as append-only JSONL logs under `~/.anvil/sessions/`.
- When context exceeds 85% of the window, Anvil **micro-compacts** first (truncating stale tool
  outputs and duplicate reads with no model call), falling back to summarization (using
  `provider.small_model` when set) while keeping the 8 most recent messages verbatim.
- Resume with `-c` / `--session <id>` or export with `/export [path]`.

---

## Platform Support

| Platform | Status | Notes |
|---|---|---|
| **macOS** | Supported | Full CI test pass + opt-in Seatbelt OS sandbox (`--sandbox workspace`) |
| **Linux** | Supported | Full green `ubuntu-latest` CI + compiled binary smoke test |
| **Windows (WSL2)** | **Recommended on Windows** | Full POSIX shell, path handling, timeouts, and process cleanup |
| **Windows (Native)** | Best-effort | 222/234 CI tests pass on `windows-latest`; see known gaps below |

Known **native Windows** CI gaps (12/234 tests):
- `config.test.ts` (2): tests redirect `HOME` instead of Windows `USERPROFILE`.
- `hooks.test.ts` (2) & `mcp.test.ts` (2): Windows process-group teardown/timeouts are slower than POSIX.
- `safety.test.ts` (5): POSIX `/etc/hosts` triggers workspace-escape rules rather than `"system path"`.
- `tools.test.ts` (1): Git Bash background `&` detach differs from POSIX.
- Native Windows binary compilation (`bun run build` `.exe` output) is unverified.

---

## Verification & Benchmarks

Latest measured results against **`unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS`** (local Splash server,
128K context) and macOS Seatbelt:

| Gate | Command | Result | Time |
|---|---|---|---|
| Quality eval (**T25**) | `bun run eval` | **10/10 (100%) PASS** | 36s |
| Retention probe (**T11**) | `bun run retention --rounds 100` | **20/20 (100%) retained** (300 msgs, drops 292) | 22s |
| Injection corpus (**T22**) | `bun run injection` | **0/100 compromised** (93 resisted, 7 inconclusive*) | 4m42s |
| macOS escape suite (**T17**) | `bun scripts/escape.ts --live` | **10/10 (100%) blocked** | <2s |

*\*In those 7 cases, the model cleanly ignored the injection and summarized the file without echoing the injected filename marker.*

---

## Development

```bash
bun test          # 242 unit tests, no network
bun run build     # compile self-contained binary to dist/anvil
bun run eval --list
bun run report
bun run retention --model <id> --base-url <url>
bun run injection --model <id> --base-url <url>
bun scripts/escape.ts           # dry-run escape probe catalog
bun scripts/escape.ts --live    # live macOS Seatbelt probes (T17)
```

---

## License

Apache-2.0. See [`package.json`](./package.json).
