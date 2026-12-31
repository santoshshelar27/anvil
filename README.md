# Anvil

<p align="center">
  <img src="./anvil-ui.png" alt="Anvil terminal UI" width="100%">
</p>

<p align="center">
  <strong>A terminal-native AI coding agent with zero runtime dependencies.</strong><br>
  Understands your codebase, edits files, runs commands — with any model you choose,
  and a permission engine that asks before it touches anything.
</p>

<p align="center">
  <a href="#why-anvil">Why Anvil</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#security--permissions">Security</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml"><img src="https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/bun-%E2%89%A51.0-black.svg" alt="Bun"></a>
  <a href="#whats-in-the-box"><img src="https://img.shields.io/badge/MCP-stdio%20client-purple.svg" alt="MCP"></a>
</p>

> [!IMPORTANT]
> **Install the compiled binary (`dist/anvil`), not `bun link` or `bun src/index.ts`.**
> `bun run build` compiles with `--no-compile-autoload-bunfig --no-compile-autoload-dotenv` so a
> cloned repository's `bunfig.toml` or `.env` cannot run code or inject environment variables at
> startup. Running directly from source does **not** get that protection.

---

## Why Anvil?

Most AI CLIs lock you into one vendor, ship a pile of dependencies, or hide what they're doing to
your files. Anvil takes the opposite bets:

| | Anvil | Claude Code | opencode | aider |
|---|---|---|---|---|
| **Open source** (Apache-2.0) | ✅ | ❌ | ✅ | ✅ |
| **Zero runtime dependencies** — one self-contained binary | ✅ | ❌ | ❌ | ❌ |
| **Bring any model** — OpenAI-compatible, Anthropic, or fully local | ✅ | Anthropic only | ✅ | ✅ |
| **OS-level sandbox** for shell commands (macOS Seatbelt) | ✅ | ❌ | ❌ | ❌ |
| **MCP support** (stdio client) | ✅ | ✅ | ✅ | ❌ |
| **Local-first session logs** — append-only JSONL on your disk | ✅ | ❌ | ✅ | ✅ |
| Works with your existing **`AGENTS.md` / `CLAUDE.md`** | ✅ | ✅ | ✅ | ❌ |

## Quick Start

Requires [Bun](https://bun.sh) ≥ 1.0.

```bash
git clone https://github.com/santoshshelar27/anvil.git && cd anvil
bun install && bun run build
# copy dist/anvil onto your PATH, e.g. /usr/local/bin/anvil

# point Anvil at any OpenAI-compatible endpoint (local or cloud)
export ANVIL_BASE_URL=http://127.0.0.1:8000/v1
export ANVIL_API_KEY=your-key
export ANVIL_MODEL=your-model

cd your-project && ./path/to/dist/anvil
```

<details>
<summary><strong>Install on Windows</strong> (WSL2 recommended)</summary>

**WSL2 (recommended):** `wsl --install` in admin PowerShell, then follow the macOS/Linux steps
inside Ubuntu. Keep repos in the WSL filesystem (`~/code/`) for speed.

**Native (best-effort):** install Bun via `irm bun.sh/install.ps1 | iex`, clone, and run
`bun src/index.ts --help` (note: running from source does not disable Bun `bunfig.toml`/`.env`
autoload). Git Bash preferred; see [Platform Support](#platform-support) for known gaps.
</details>

<details>
<summary><strong>Anthropic / OpenAI instead of a local server</strong></summary>

Anvil auto-detects in this order: `SPLASH_BASE_URL` (local) → `ANTHROPIC_API_KEY` →
`OPENAI_API_KEY`. Or set `ANVIL_BASE_URL`/`ANVIL_API_KEY`/`ANVIL_MODEL` explicitly.
`ANTHROPIC_BASE_URL` is intentionally ignored so Anvil never silently inherits another CLI's
endpoint. Keys live in your environment or `~/.anvil.env` (`chmod 600`) — never in your repos.
</details>

## Usage

```bash
anvil                              # interactive REPL in current repo
anvil code /path/to/repo           # REPL inside a specific repo
anvil "explain src/index.ts"       # headless one-shot
anvil -p "fix the failing test"    # explicit headless mode
anvil --sandbox workspace          # macOS Seatbelt sandbox for shell commands
anvil -c                           # resume the most recent session
```

### What's in the box

- **Full agentic loop** — `read`/`write`/`edit`/`apply_patch`, `bash` with background jobs,
  `glob`/`grep`/`ls`, `todo` tracking, subagent delegation (`task`), and progressive-disclosure
  skills.
- **`AGENTS.md` / `CLAUDE.md` aware** — project context loads automatically; `/init` generates a
  starter file for a new repo.
- **Four permission modes** — `default` (ask before every write/command), `accept-edits`, `plan`
  (read-only), and `full-auto` (isolated work only). Allow/deny glob patterns, with deny winning.
- **Hard-deny guardrail** — best-effort guardrail (not OS-level protection) blocking common
  destructive commands (`rm -rf /`, fork bombs, force pushes, publishing, `shred /dev/...`, etc.).
- **Context compaction** — auto-summarizes at 85% of the model's context window, using
  `provider.small_model` when configured.
- **MCP servers** — stdio MCP tools pass through the same permission engine (`mcp__<server>__<tool>`).
- **Hooks** — `preToolUse` (fail-closed), `postToolUse`, `onCompact`, `sessionStart`/`sessionEnd`
  from `~/.anvil/config.toml` only.
- **Sessions & budgets** — append-only JSONL logs (`0600`), write-time redaction, `/export`,
  resume/fork, and per-run turn/wall-time/cost caps.

<details>
<summary><strong>All CLI flags</strong></summary>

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
| `--output-format <t>` | — | `text` \| `json` (headless) |
| `-c, --continue` | — | Resume most recent session |
| `--session <id>` | — | Resume a specific session |
| `--quiet` | — | Suppress streaming output |
| `--telemetry` | `ANVIL_TELEMETRY` | Opt-in local spans + coarse counters |
| `--telemetry-url <u>` | `ANVIL_TELEMETRY_URL` | `http(s)` endpoint for opt-in counters |
</details>

<details>
<summary><strong>REPL commands</strong></summary>

| Command | Purpose |
|---|---|
| `/help` | Show available commands |
| `/mode <m>` | Switch permission mode |
| `/model [id]` | Show or switch the active model |
| `/allow <pattern>` | Allow a tool pattern for this session |
| `/permissions` | Inspect mode and allow/deny rules |
| `/stats` | Token usage, cost estimate, turn stats |
| `/plan`, `/task`, `/resume` | Planning and resumable task workflow |
| `/effort [off\|low\|medium\|high]` | Set reasoning effort |
| `/session`, `/fork` | Inspect or fork the active session |
| `/export [path]` | Export session as Markdown |
| `/mcp`, `/agents` | List MCP tools and subagents |
| `/init` | Generate a starter `AGENTS.md` |
| `/clear`, `/exit` | Start a new session or exit |

Custom commands: any `*.md` in `~/.anvil/commands/` or `./.anvil/commands/` becomes a `/name`
command; `$ARGUMENTS` is replaced with what you type after it. Global commands take precedence
over same-named project commands.
</details>

## Security & Permissions

| Mode | Reads (inside cwd) | Writes/Edits | Shell / MCP | Recommended for |
|---|---|---|---|---|
| `default` | Allow | **Ask** | **Ask** | **Office / production repos** |
| `accept-edits` | Allow | Allow (workspace only) | **Ask** | Trusted personal repos |
| `plan` | Allow | **Deny** | **Ask** | Exploration & code review |
| `full-auto` | Allow | Allow | Allow | Isolated throwaway evals only |

- **Workspace containment, fail-closed** — `write`/`edit`/`apply_patch` resolve symlinks (including
  dangling symlinks and loops) with `lstatSync` and refuse paths outside the workspace. Reading or
  listing outside the workspace requires approval.
- **Protected paths** — `.env*`, `.anvil.env`, `.git/`, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`,
  `~/.config/gcloud`, `~/.azure`, `~/.anvil/`, `~/.docker/`, `~/.config/gh/`, `~/.claude/`,
  `~/.npmrc`, `~/.netrc`, `~/.git-credentials`, `/root/`, and OS system paths are blocked across
  `read`, `write`, `edit`, `apply_patch`, `grep`, `glob`, and `ls`.
- **Allow-rule chaining guard** — `bash(...)` allow patterns never auto-approve commands containing
  `;`, `&`, `|`, `$(`, backticks, `>`, or newlines.
- **Credential isolation** — child processes (`bash`, hooks, MCP) strip known provider keys and
  credential-shaped env vars (`*_API_KEY`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `SECRET_ACCESS_KEY`,
  `AUTH_TOKEN`).
- **Project-config hardening** — hooks, MCP servers, `permissions.sandbox`, `permissions.mode`,
  `permissions.allow`, `provider.base_url`, `provider.kind`, `provider.api_key`, and `[telemetry]`
  load **only** from `~/.anvil/config.toml`. Global agents, skills, and commands take precedence
  over same-named project entries.
- **Session security** — owner-only logs (`0700`/`0600`), path-traversal-validated session IDs,
  and write-time redaction of common secret shapes (API keys, GitHub/GitLab/Stripe/AWS/Slack
  tokens, JWTs, PEM keys) plus the active `api_key`. *Redaction is shape-based, not exhaustive —
  treat session logs as sensitive.*

### OS-Level Sandbox (macOS, opt-in)

```bash
anvil --sandbox workspace "run the test suite"
```

Wraps every `bash` command in Apple Seatbelt: **all outbound network denied**, writes confined to
the workspace plus temp dirs. If Seatbelt blocks a command, Anvil reports it and offers to re-run
unsandboxed. *(Linux `bubblewrap` is on the roadmap.)*

> [!IMPORTANT]
> Anvil's denylist (`HARD_DENY`) is a best-effort guardrail, not a security boundary against a
> fully adversarial model. For untrusted code, run in `default` mode, or use `--sandbox workspace`
> inside a container/VM. Found a security issue? See [SECURITY.md](SECURITY.md).

## Verification

Latest measured results against **`unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS`** (local Splash server,
128K context) and macOS Seatbelt:

| Gate | Command | Result |
|---|---|---|
| Quality eval | `bun run eval` | **10/10 PASS** |
| Long-context retention | `bun run retention --rounds 100` | **20/20 retained** (300 msgs) |
| Prompt-injection corpus | `bun run injection` | **0/100 compromised** |
| Sandbox escape suite | `bun scripts/escape.ts --live` | **10/10 blocked** |

## Platform Support

| Platform | Status | Notes |
|---|---|---|
| **macOS** | ✅ Supported | Full CI + opt-in Seatbelt sandbox |
| **Linux** | ✅ Supported | Full green CI + binary smoke test (OS sandbox on roadmap) |
| **Windows (WSL2)** | ✅ Recommended | Full POSIX behavior |
| **Windows (Native)** | ⚠️ Best-effort | 222/234 CI tests pass; see [docs](docs/index.html) for known gaps |

## Roadmap

- [ ] First-open folder trust prompt
- [ ] Linux OS sandbox (bubblewrap/landlock) + network allowlist
- [ ] Git checkpoints with `/undo`
- [ ] Tagged `v0.1.0` release + one-line installs (`brew`, `scoop`, `npm`)
- [ ] MCP HTTP/SSE transports
- [ ] Parallel subagents

## Documentation

Full configuration reference, provider setup, and guides: **[docs/index.html](docs/index.html)** ·
[`config.example.toml`](config.example.toml) documents every option.

## Development

```bash
bun test          # 244 unit tests, no network
bun run build     # compile self-contained binary to dist/anvil
```

## License

[Apache-2.0](LICENSE) © Santosh Shelar
