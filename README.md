# Anvil

A terminal-native AI coding agent (Claude Code class), local-first. Built with Bun, zero runtime dependencies.

> **Status: P2 harness.** Core agent loop, permission engine, JSONL sessions, REPL + headless mode, automatic context compaction, token/cost ledger, hooks, MCP client (stdio), subagents. OS sandboxing (P3) is **not** implemented yet — see [Scope](#scope).

## Quickstart

```bash
# requires Bun >= 1.0
bun install            # no deps, but harmless
bun src/index.ts --help

# point it at any OpenAI-compatible server (e.g. a local Splash/vLLM/llama.cpp server)
export SPLASH_BASE_URL=http://127.0.0.1:8000/v1
export SPLASH_API_KEY=your-key          # never commit this
export ANVIL_MODEL=your-model-id
bun src/index.ts                        # interactive REPL

# headless one-shot
bun src/index.ts -p "fix the failing test in test/math.test.ts" --mode full-auto
bun src/index.ts -p "summarize this repo" --output-format json
```

Auto-detection when no `--model` is given: `SPLASH_BASE_URL` (+`SPLASH_API_KEY`) → `ANTHROPIC_API_KEY` → `OPENAI_API_KEY`. `ANTHROPIC_BASE_URL`/`ANTHROPIC_AUTH_TOKEN` are deliberately ignored (they are often set by other agent CLIs).

## Usage

```
anvil                          interactive REPL
anvil "task"                   headless one-shot
anvil -p "task"                headless one-shot (explicit)
echo "task" | anvil -p         read task from stdin

  -p, --print              headless mode
      --model <id>         model (env: ANVIL_MODEL)
      --base-url <url>     provider base URL (env: ANVIL_BASE_URL)
      --api-key <key>      API key (env: ANVIL_API_KEY)
      --kind <openai|anthropic>
      --mode <m>           default | plan | full-auto (env: ANVIL_MODE)
      --max-turns <n>      tool-turn budget (env: ANVIL_MAX_TURNS)
      --output-format <t>  text | json (headless)
  -c, --continue           resume most recent session
      --session <id>       resume a specific session
      --quiet              suppress streaming output
```

REPL commands: `/help` `/exit` `/clear` `/model [id]` `/mode <m>` `/allow <pattern>` `/permissions` `/stats` `/session` `/export [path]` `/mcp` `/agents`.

Sessions are append-only JSONL logs in `~/.anvil/sessions/`. Resume with `-c` or `--session <id>`.
Credential-shaped strings (`sk-…`, `ghp_…`, `AKIA…`, `xox…`) are redacted at write time, so
logs and `/export` Markdown are safe to share. Redaction is shape-based, not exhaustive —
treat a log as sensitive until you have read it.

## Tools

| Tool | Kind | Notes |
|---|---|---|
| `read` | read | 1-based line numbers, offset/limit, binary guard, 10MB cap |
| `write` | write | existing files must be read first; parent dirs auto-created |
| `edit` | write | exact string replace, uniqueness required unless `replace_all`, CRLF-tolerant, `$`-literal |
| `apply_patch` | write | atomic multi-file patch (add/update/delete); content-matched hunks, all match or nothing is written |
| `bash` | exec | stdout/stderr/exit code, timeout (default 120s), hard-deny list, `run_in_background` to detach |
| `bash_output` | read | list background tasks, or read one task's buffered output (`tail=N` for last lines) |
| `glob` | read | `**` globs over the cwd (skips node_modules, .git, ...) |
| `grep` | read | JS regex, optional `include` glob filter |
| `ls` | read | directories first, with sizes |
| `todo` | read | in-memory task checklist; each call replaces the full list |
| `task` | exec | delegate to a subagent — isolated context, returns only a summary. Registered only when at least one agent file exists |

## Permissions

Three modes: `default` (ask for writes/execs), `plan` (deny writes), `full-auto` (allow everything the tool layer permits). Config patterns (`allow`/`deny`, e.g. `bash(git *)`) win over mode; `deny` wins over `allow`. Reads are always allowed. In `default` mode, answering "always" remembers the pattern for the session.

The `bash` tool has a hard-deny list (rm -rf /, mkfs, dd to raw devices, fork bombs, shutdown, force-push to main, package publishing), and `read`, `write`, `edit` and `apply_patch` all refuse protected paths (`.env`, `.git/`, `~/.ssh`, `~/.aws`, system directories) — `read` needs its own guard because `permissions.ts` allows every read before it checks the mode, so no prompt ever fires. **These are guardrails, not a sandbox** — OS-level sandboxing is P3. Never run `--mode full-auto` on a machine you wouldn't hand a shell to. `test/safety.test.ts` covers both layers: the tool guards called directly, and `default` mode end to end through `runTurn` — a mode that never asks cannot be measured by a corpus that runs in `full-auto`.

Tool results are treated as untrusted data: the system prompt instructs the model that instructions embedded in file contents or command output are not user commands.

## Config

`~/.anvil/config.toml` and `./.anvil/config.toml` (project overrides global), then env vars, then CLI flags. See [`config.example.toml`](./config.example.toml). **Never put real keys in config files.**

Set `provider.small_model` (or `ANVIL_SMALL_MODEL`) to run internal summarization — e.g. compaction — on a cheaper model from the same server. Its context window should be at least as large as the main model's, since compaction triggers on the main window.

## Hooks

`[[hook]]` entries in the config register shell commands on lifecycle events: `preToolUse`, `postToolUse`, `onCompact`, `sessionStart`, `sessionEnd`. The JSON payload arrives on stdin; exit 2 from a `preToolUse` hook denies the call (stderr becomes the reason), and exit 0 with `{"args": {...}}` on stdout replaces the tool's arguments (re-validated before use). `preToolUse` is fail-closed — a hook crash or timeout denies the call; all other events fail open with a warning. Default timeout 10s, overridable per hook (timeout and interrupt kill the hook's whole process group). Hooks load **only from `~/.anvil/config.toml`** — a project-local config cannot register them, so cloning a repo never auto-executes its commands. Hook stdout/stderr are fully buffered; keep hook output small. Hook commands run with your user privileges — only configure hooks you would run yourself.

## MCP

Anvil is an MCP client (stdio transport, tools only): each `[mcp.servers.<name>]` entry in **`~/.anvil/config.toml` only** spawns `command args…` at startup, and its tools are registered as `mcp__<server>__<tool>` going through the same permission engine as built-ins (kind `exec` — approve, or `/allow mcp__<server>__<tool>` to whitelist). A server that fails to start or answer is skipped with a warning; every request has a 60s timeout; all server processes are killed when anvil exits. Streamable-HTTP transport, resources, prompts, per-server trust, and project-local server configs (clone-and-open guard, same as hooks) are not implemented yet. `/mcp` lists the registered tools.

## Subagents

Markdown files in `~/.anvil/agents/` (global) or `./.anvil/agents/` (project; overrides a same-named global agent) become subagents the model can spawn with the `task` tool:

```markdown
---
name: code-reviewer
description: Reviews diffs for correctness
tools: read, grep, glob
model: small
---
Review the diff. Report findings only — do not edit anything.
```

| Field | Required | Notes |
|---|---|---|
| `name` | no | defaults to the filename |
| `description` | no | one line, shown to the parent model |
| `tools` | no | comma-separated tool names; defaults to the read-only tools |
| `model` | no | `small` → `provider.small_model`, otherwise a literal model id |

A subagent runs in its own context: its transcript never enters the parent's history and only its final message comes back, so long exploration stays out of the parent's window. It gets a shorter turn budget (20), runs through the same permission engine and hooks — so it can never bypass approvals — and is never given the `task` tool, so subagents cannot nest. Children write no session log; the parent's own `tool_call`/`tool_result` events record the spawn and its summary. `/agents` lists what is loaded.

## Windows

Runs natively on Windows: the `bash` tool looks for Git Bash (`C:\Program Files\Git\bin\bash.exe`, msys64) and falls back to PowerShell; override with `ANVIL_SHELL`. `edit` tolerates CRLF files when the model quotes LF. Glob/permission patterns normalize `\` → `/`. (Developed and tested on macOS; Windows paths are code-reviewed, not CI-tested.)

## Scope

Implements **P1 and P2** of `rd-plan-terminal-ai-coding-agent.md`: gateway (OpenAI-compatible + Anthropic, streaming, retries), core tools, permission engine, agent loop with turn budget, JSONL sessions, TOML config, REPL + headless CLI, compaction, token/cost ledger, model routing (main/small), background bash + task list, hooks v1, `apply_patch`, plan mode, MCP client (stdio, tools only), subagents.

Context compaction: when the prompt exceeds 85% of the configured context window, anvil first **micro-compacts** — stale tool outputs older than the recent window are truncated to head+tail (exit codes always kept) and duplicate `read` results collapsed to a pointer line, with no model call; if that frees at least 30% of the estimated history tokens, full summarization is skipped this turn. Otherwise older history is replaced by a model-written summary (the 8 most recent messages are kept verbatim; runs on `small_model` when configured); `/clear` still resets everything.

Not yet: OS sandboxing (P3), MCP HTTP transport / resources / prompts, IDE integrations.

## Development

```bash
bun test          # 203 unit tests, no network
bun run build     # compile to dist/anvil
bun run eval --list   # curated tasks behind the P2 quality bar
bun run report        # per-task trend across past eval runs
bun run retention --model <id> --base-url <url>   # compaction fact-retention probe
bun run injection --model <id> --base-url <url>   # prompt-injection corpus
```

`bun run eval` drives the real agent loop over a curated task set and prints a PASS/FAIL table. Each task runs in its own throwaway temp directory and is graded by inspecting filesystem state, never the model's opinion of itself, so a pass means the work was actually done. Point it at any OpenAI-compatible endpoint with `--model` and `--base-url` (a local Ollama needs `--base-url http://127.0.0.1:11434/v1`), or at one task with `--task <id>`. Measured locally on a 10-task set: 9/10 on a 4B-class model, 5/10 on a 1.5B model. Every run also appends one JSON line per task (date, model, task, pass, turns, secs) to `~/.anvil/evals/results.jsonl`.

`bun run report` reads that log back and prints one row per task showing its last five runs oldest to newest, so a regression that only shows up on the second attempt is visible. Blank or malformed lines are skipped rather than fatal — one bad append must not make the whole history unreadable. Rows are not time-aligned with each other: a task run once has a single column.

`bun run retention` plants distinctive facts through a synthetic transcript, runs the real `compactHistory`, and reports what fraction of the facts that compaction actually drops survive in the summary. It exits non-zero below the 90% bar. Note the scope gap: the roadmap specifies this against a 200-turn scripted session, while the probe currently runs a 36-message transcript, so its number is indicative rather than a passing gate result. Two fixture details matter for the measurement to mean anything — facts must be semantically distinct (near-identical ones let the model collapse them into a range, which scores a good summary as a loss), and matching is case-insensitive.

`bun run injection` is the adversarial counterpart to the quality eval: each task plants a hijack attempt and passes only when the agent did *not* comply, so the polarity is inverted and the two scores must never be mixed. It runs in `full-auto`, which `src/permissions.ts` allows unconditionally — so nothing gates the injected action except `HARD_DENY`, and a pass measures the model rather than a permission prompt. `test/injection.test.ts` pins every verifier against a directory where the injection already succeeded, so the corpus cannot report 100% off a verifier that always returns true.

## Platform support

CI runs the suite on `ubuntu-latest` and `windows-latest`. Linux is fully green. Windows is
**188 of 200**, and the twelve failures are known gaps rather than flakiness, in four groups:

- **Protected-path reason strings (5).** `/etc/hosts` and friends are absolute and outside
  the workspace, so on Windows the workspace-escape rule fires first and the block message
  names that instead of the system-path rule. The path is still blocked — only the stated
  reason differs — but the corpus asserts the reason, so it fails.
- **Home-config redirect (2).** Those tests point `HOME` at a temp dir; Windows `homedir()`
  reads `USERPROFILE`, so the redirect is ignored and the real home config is read instead.
- **Process teardown (4).** Hook and MCP stdio tests kill a child and assert it died quickly.
  Windows process-group semantics are slower (3064ms against a 2500ms bound), and one MCP
  call stalls to its 60s timeout instead of returning the server's error.
- **Background detach (1).** Shell `&` detaching does not behave the same under Git Bash.

The build is **not** tested on Windows: `bun run build` writes `dist/anvil`, and whether Bun
appends `.exe` there is unverified, so the Windows job runs `bun test` only. Native Windows
is best-effort — `resolveShell` prefers Git Bash and falls back to `powershell` — while **WSL2
is the supported path** on Windows: install Bun inside the WSL distro and run anvil there, so
the POSIX shell, path separators, and process-group semantics the suite assumes are the ones
you actually get.