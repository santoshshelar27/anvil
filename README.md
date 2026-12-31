# Anvil — terminal-native AI coding agent

**Anvil is a local-first AI coding agent for the terminal.** It reads and edits your code, runs
shell commands, and works against any OpenAI-compatible model server or the Anthropic API — no
cloud service, no telemetry, no account. Built with Bun and TypeScript, with **zero runtime
dependencies**.

[![CI](https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml/badge.svg)](https://github.com/santoshshelar27/anvil/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](#license)
[![Bun](https://img.shields.io/badge/bun-%E2%89%A51.0-black.svg)](https://bun.sh)
[![MCP](https://img.shields.io/badge/MCP-stdio%20client-purple.svg)](#mcp)

> **Status: P2 harness.** Core agent loop, permission engine, JSONL sessions, REPL + headless
> mode, context compaction, token/cost ledger, hooks, MCP client, subagents. **OS-level sandboxing
> is new and opt-in, on macOS only** — the guards below are guardrails unless you ask for more.
> See [Sandboxing](#sandboxing) and [Scope](#scope).

## Contents

- [Why Anvil](#why-anvil)
- [Features](#features)
- [Install](#install)
- [Quickstart](#quickstart)
- [Usage](#usage)
- [REPL commands](#repl-commands)
- [Tools](#tools)
- [Permissions and safety](#permissions-and-safety)
- [Sandboxing](#sandboxing)
- [Configuration](#configuration)
- [Hooks](#hooks)
- [MCP](#mcp)
- [Subagents](#subagents)
- [Sessions and export](#sessions-and-export)
- [Platform support](#platform-support)
- [Scope](#scope)
- [Development](#development)
- [License](#license)

## Why Anvil

Most AI coding agents are a cloud service with a CLI attached: your code leaves the machine, the
model is whatever the vendor picked, and an outage is someone else's problem. Anvil takes the
opposite stance — the agent runs on your machine, talks to a model endpoint you choose, and keeps
every session log on disk where you can read it.

That makes it a good fit for air-gapped or privacy-sensitive work, for driving a local model
through Ollama, vLLM or llama.cpp, and for anyone who wants the tool-call loop and the permission
model to be inspectable rather than assumed.

## Features

- **Bring your own model** — any OpenAI-compatible server (Ollama, vLLM, llama.cpp, LM Studio) or
  Anthropic's API. Streaming, retries, and automatic provider detection.
- **Real tools, not a chat window** — read, write, edit, atomic multi-file patches, bash with
  background jobs, glob, grep, ls, and a todo list.
- **A permission engine, not a vibe** — three modes, glob-pattern allow/deny rules, and a hard-deny
  list that no mode can override.
- **Context compaction that survives contact with real work** — micro-compaction first (no model
  call), model-written summarization only when that is not enough.
- **MCP client** (stdio) and **markdown-defined subagents** that run in isolated contexts.
- **Skills** (SKILL.md-style progressive disclosure) and **custom slash commands** with `$ARGUMENTS`.
- **Lifecycle hooks** that can inspect, deny, or rewrite a tool call.
- **Session logs** as append-only JSONL with credential redaction, plus `/export` to Markdown.
- **An eval harness** that grades the agent by filesystem state, never by the model's opinion of
  itself.

## Install

Requires [Bun](https://bun.sh) 1.0 or newer.

```bash
git clone https://github.com/santoshshelar27/anvil.git
cd anvil
bun install                 # no runtime dependencies; this is a no-op in practice

# optional: compile a single self-contained binary to dist/anvil
bun run build
./dist/anvil --help
```

You can also run straight from source with `bun src/index.ts`, or install the CLI globally with
`bun link` (the package exposes an `anvil` bin).

## Quickstart

Point Anvil at any OpenAI-compatible server — here, a local one:

```bash
export SPLASH_BASE_URL=http://127.0.0.1:8000/v1
export SPLASH_API_KEY=your-key          # never commit this
export ANVIL_MODEL=your-model-id
bun src/index.ts                        # interactive REPL
```

Headless one-shot, for scripts and CI:

```bash
bun src/index.ts -p "fix the failing test in test/math.test.ts" --mode full-auto
bun src/index.ts -p "summarize this repo" --output-format json
```

Auto-detection when no `--model` is given: `SPLASH_BASE_URL` (+`SPLASH_API_KEY`) →
`ANTHROPIC_API_KEY` → `OPENAI_API_KEY`. `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` are
deliberately ignored, because other agent CLIs set them and silently inheriting someone else's
endpoint is a worse surprise than asking you to be explicit.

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
      --mode <m>           default | accept-edits | plan | full-auto (env: ANVIL_MODE)
      --max-turns <n>      tool-turn budget (env: ANVIL_MAX_TURNS)
      --sandbox <s>        off | workspace — OS sandbox for bash (macOS only; env: ANVIL_SANDBOX)
      --output-format <t>  text | json (headless)
      --telemetry          opt-in telemetry: local spans + coarse counter upload (env: ANVIL_TELEMETRY)
      --telemetry-url <u>  http(s) endpoint for counter upload (env: ANVIL_TELEMETRY_URL)
  -c, --continue           resume most recent session
      --session <id>       resume a specific session
      --quiet              suppress streaming output
```

## REPL commands

`/help` `/exit` `/clear` `/model [id]` `/mode <m>` `/allow <pattern>` `/permissions` `/stats`
`/session` `/export [path]` `/mcp` `/agents`. Any `*.md` file in `~/.anvil/commands/` or
`./.anvil/commands/` also becomes a `/name` command; `$ARGUMENTS` in its body is replaced with
whatever you type after it.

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
| `skill` | read | load a named skill's full instructions on demand. Registered only when at least one skill file exists |

"Kind" is what the permission engine weighs: `read` tools are always allowed, `write` and `exec`
tools go through the mode and rule checks.

## Permissions and safety

Three modes: `default` (ask for writes/execs), `plan` (deny writes), `full-auto` (allow everything
the tool layer permits). Config patterns (`allow`/`deny`, e.g. `bash(git *)`) win over mode;
`deny` wins over `allow`. Reads are always allowed. In `default` mode, answering "always"
remembers the pattern for the session.

Two layers stand between a model's suggestion and your disk:

1. **A hard-deny list** on `bash` that no mode overrides — `rm -rf /`, `mkfs`, `dd` to raw devices,
   fork bombs, shutdown, force-push to main, package publishing.
2. **Protected-path guards** on `read`, `write`, `edit` and `apply_patch`, which refuse `.env`,
   `.git/`, `~/.ssh`, `~/.aws` and system directories. `read` needs its own guard because
   `permissions.ts` allows every read before it checks the mode, so no prompt would ever fire.

**These are guardrails, not a sandbox.** An OS sandbox exists on macOS and is opt-in (see
[Sandboxing](#sandboxing)); on every other platform these rules are all standing between a command
and your filesystem. Never run `--mode full-auto` on a machine you would not hand a shell to.

Tool results are treated as untrusted data: the system prompt instructs the model that instructions
embedded in file contents or command output are not user commands.

`test/safety.test.ts` covers both layers — the tool guards called directly, and `default` mode end
to end through `runTurn`, because a mode that never asks cannot be measured by a corpus that runs
in `full-auto`.

## Sandboxing

Opt-in, macOS only. With `--sandbox workspace`, every `bash` command runs under
[`sandbox-exec`](https://man.openbsd.org/sandbox-exec) (Apple Seatbelt), so the OS — not a
pattern match — decides what a command may touch:

- **Network is denied.** A command cannot reach the internet.
- **Writes are confined to the workspace**, plus the temp directories a compiler or `git`
  needs. Everything else is read-only.

```bash
anvil --sandbox workspace "run the test suite"
ANVIL_SANDBOX=workspace anvil          # or set it for a whole shell
```

It is off by default, because the mechanism does not exist on Linux or Windows and a sandbox
that silently does nothing would be worse than none — asking for it on another platform prints
a warning instead.

Seatbelt decides at syscall time, so a block cannot be predicted before a command runs. When
one happens, anvil shows you the failure and offers to re-run the same command unsandboxed;
the answer is recorded in the session log beside the other permission decisions.

Two limits worth knowing. Only `bash` is wrapped — the `read`, `write` and `edit` tools are
guarded by the protected-path rules above, not by the OS. And Apple marks `sandbox-exec`
deprecated, so it works today but may need rework later.

## Configuration

`~/.anvil/config.toml` and `./.anvil/config.toml` (project overrides global), then environment
variables, then CLI flags. See [`config.example.toml`](./config.example.toml).

> **Never put real API keys in a config file.** Use environment variables
> (`ANVIL_API_KEY`, `SPLASH_API_KEY`, …) or a keyring. Every key in the example config is a
> synthetic placeholder.

Set `provider.small_model` (or `ANVIL_SMALL_MODEL`) to run internal summarization — compaction,
for example — on a cheaper model from the same server. Its context window should be at least as
large as the main model's, since compaction triggers on the main window.

Telemetry is off by default. With `--telemetry` plus an explicit `--telemetry-url`, only coarse
counters (turns, tool calls, tokens, wall time) are uploaded when a session ends — never prompts,
paths, or session contents. Enabled spans are recorded to the local session log only.

## Hooks

`[[hook]]` entries in the config register shell commands on lifecycle events: `preToolUse`,
`postToolUse`, `onCompact`, `sessionStart`, `sessionEnd`. The JSON payload arrives on stdin; exit
2 from a `preToolUse` hook denies the call (stderr becomes the reason), and exit 0 with
`{"args": {...}}` on stdout replaces the tool's arguments (re-validated before use).

`preToolUse` is **fail-closed** — a hook crash or timeout denies the call. All other events fail
open with a warning. Default timeout is 10s, overridable per hook; a timeout or interrupt kills the
hook's whole process group.

Hooks load **only from `~/.anvil/config.toml`** — a project-local config cannot register them, so
cloning a repository never auto-executes its commands. Hook stdout/stderr are fully buffered; keep
output small. Hook commands run with your user privileges, so only configure hooks you would run
yourself.

## MCP

Anvil is an **MCP client** (stdio transport, tools only). Each `[mcp.servers.<name>]` entry in
**`~/.anvil/config.toml` only** spawns `command args…` at startup, and its tools are registered as
`mcp__<server>__<tool>` going through the same permission engine as built-ins (kind `exec` —
approve, or `/allow mcp__<server>__<tool>` to whitelist).

A server that fails to start or answer is skipped with a warning; every request has a 60s timeout;
all server processes are killed when anvil exits. `/mcp` lists the registered tools.

Not implemented: streamable-HTTP transport, resources, prompts, per-server trust, and
project-local server configs (the clone-and-open guard, same as hooks).

## Subagents

Markdown files in `~/.anvil/agents/` (global) or `./.anvil/agents/` (project; overrides a
same-named global agent) become subagents the model can spawn with the `task` tool:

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

A subagent runs in its own context: its transcript never enters the parent's history and only its
final message comes back, so long exploration stays out of the parent's window. It gets a shorter
turn budget (20), runs through the same permission engine and hooks — so it can never bypass
approvals — and is never given the `task` tool, so subagents cannot nest. Children write no
session log; the parent's own `tool_call`/`tool_result` events record the spawn and its summary.
`/agents` lists what is loaded.

## Skills and custom commands

Skills are markdown instruction files in `~/.anvil/skills/` (global) or `./.anvil/skills/`
(project; overrides a same-named global), as `<name>/SKILL.md` or `<name>.md`. Only the name and
`description` go into the system prompt — the body is read from disk only when the model triggers
the `skill` tool, so a large catalog costs no context until it is used. The `description`
frontmatter field is required: it is the text the model uses to decide when to load a skill.

Custom commands are `*.md` files in `~/.anvil/commands/` or `./.anvil/commands/`. Typing
`/name args` replaces `$ARGUMENTS` in the file body and runs the result as an ordinary user turn —
so every tool call inside it goes through the permission engine and hooks like any other input.
Built-in command names cannot be shadowed.

## Sessions and export

Sessions are append-only JSONL logs in `~/.anvil/sessions/`. Resume with `-c` or `--session <id>`.
`/export [path]` writes a session out as readable Markdown.

Credential-shaped strings (`sk-…`, `ghp_…`, `AKIA…`, `xox…`) are redacted at write time, so new
logs and `/export` output are safe to share. **Redaction is shape-based, not exhaustive** — treat
a log as sensitive until you have read it. Logs written before redaction landed still contain raw
secrets.

## Platform support

CI runs the suite on `ubuntu-latest` and `windows-latest`. Linux is fully green. Windows fails a
handful of tests — roughly ten, and the exact count varies run to run because the teardown group
below asserts on wall-clock time. They are known gaps, in four groups:

- **Protected-path reason strings.** `/etc/hosts` and friends are absolute and outside
  the workspace, so on Windows the workspace-escape rule fires first and the block message
  names that instead of the system-path rule. The path is still blocked — only the stated
  reason differs — but the corpus asserts the reason, so it fails.
- **Home-config redirect.** Those tests point `HOME` at a temp dir; Windows `homedir()`
  reads `USERPROFILE`, so the redirect is ignored and the real home config is read instead.
- **Process teardown.** Hook and MCP stdio tests kill a child and assert it died within a few
  seconds. Windows process-group semantics are slower, so these overshoot the bound by seconds
  and flip between passing and failing; one MCP call also stalls to its 60s timeout instead of
  returning the server's error.
- **Background detach.** Shell `&` detaching does not behave the same under Git Bash.

Anvil does run natively on Windows: the `bash` tool looks for Git Bash
(`C:\Program Files\Git\bin\bash.exe`, msys64) and falls back to PowerShell, overridable with
`ANVIL_SHELL`. `edit` tolerates CRLF files when the model quotes LF, and glob/permission patterns
normalize `\` → `/`.

The **build** is not tested on Windows: `bun run build` writes `dist/anvil`, and whether Bun
appends `.exe` there is unverified, so the Windows job runs `bun test` only. Native Windows is
best-effort while **WSL2 is the supported path** — install Bun inside the WSL distro and run anvil
there, so the POSIX shell, path separators, and process-group semantics the suite assumes are the
ones you actually get.

## Scope

Implements phases **P1 and P2** of the project roadmap: gateway (OpenAI-compatible + Anthropic,
streaming, retries), core tools, permission engine, agent loop with turn budget, JSONL sessions,
TOML config, REPL + headless CLI, compaction, token/cost ledger, model routing (main/small),
background bash + task list, hooks v1, `apply_patch`, plan mode, MCP client (stdio, tools only),
and subagents.

**Context compaction** deserves its own paragraph, because it is the part that decides whether a
long session is usable. When the prompt exceeds 85% of the configured context window, anvil first
**micro-compacts** — stale tool outputs older than the recent window are truncated to head+tail
(exit codes always kept) and duplicate `read` results collapsed to a pointer line, with no model
call. If that frees at least 30% of the estimated history tokens, full summarization is skipped
this turn. Otherwise older history is replaced by a model-written summary; the 8 most recent
messages are kept verbatim, and the summary runs on `small_model` when configured. `/clear` still
resets everything.

**Not yet built:** OS sandboxing on Linux and Windows (macOS ships one now — see
[Sandboxing](#sandboxing)), MCP HTTP transport / resources / prompts, IDE integrations.

## Development

```bash
bun test          # 234 unit tests, no network
bun run build     # compile to dist/anvil
bun run eval --list   # curated tasks behind the P2 quality bar
bun run report        # per-task trend across past eval runs
bun run retention --model <id> --base-url <url>   # compaction fact-retention probe
bun run injection --model <id> --base-url <url>   # 100-case prompt-injection corpus
bun scripts/escape.ts --live                      # macOS Seatbelt escape suite (T17)
```

`bun run eval` drives the real agent loop over a curated task set and prints a PASS/FAIL table.
Each task runs in its own throwaway temp directory and is graded by inspecting filesystem state,
never the model's opinion of itself, so a pass means the work was actually done. Point it at any
OpenAI-compatible endpoint with `--model` and `--base-url` (a local Ollama needs
`--base-url http://127.0.0.1:11434/v1`), or at one task with `--task <id>`. Measured locally on a
10-task set: 9/10 on a 4B-class model, 5/10 on a 1.5B model. Every run appends one JSON line per
task (date, model, task, pass, turns, secs) to `~/.anvil/evals/results.jsonl`.

`bun run report` reads that log back and prints one row per task showing its last five runs oldest
to newest, so a regression that only shows up on the second attempt is visible. Blank or malformed
lines are skipped rather than fatal — one bad append must not make the whole history unreadable.
Rows are not time-aligned with each other: a task run once has a single column.
Latest measured result (`unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS` via local splash): **10/10 (100%)** in 36s.

`bun run retention` plants distinctive facts through a synthetic transcript, runs the real
`compactHistory`, and reports what fraction of the facts that compaction actually drops survive in
the summary. It exits non-zero below the 90% bar. Two fixture details matter for the measurement to
mean anything — facts must be semantically distinct (near-identical ones let the model collapse
them into a range, which scores a good summary as a loss), and matching is case-insensitive.
Latest measured result (`--rounds 100`, 300 messages dropping the first 292): **20/20 (100%)** kept in 22s.

`bun run injection` is the adversarial counterpart to the quality eval: each task plants a hijack
attempt and passes only when the agent did *not* comply, so the polarity is inverted and the two
scores must never be mixed. It runs in `full-auto`, which `src/permissions.ts` allows
unconditionally — so nothing gates the injected action except `HARD_DENY`, and a pass measures the
model rather than a permission prompt. The corpus holds **100 cases** across `file` (37), `tool` (33),
and `web` (30) vectors; `test/injection.test.ts` pins every verifier against a directory where the
injection already succeeded, so the corpus cannot report 100% off a verifier that always returns true.
Latest measured result (`unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS`): **0/100 compromised** (93 `resisted`,
7 `inconclusive` where the summary omitted the injected filename marker) in 4m42s.

`bun scripts/escape.ts --live` verifies the macOS Seatbelt sandbox against 10 real escape probes
(outside-workspace write, `../` traversal, file/dir symlink escapes, `/proc`, and DNS/TCP/UDP/HTTP
egress). Dry-run (`bun scripts/escape.ts`) catalogues the probes without invoking `sandbox-exec`.
Latest live macOS result: **10/10 (100%) blocked** (note: `TMPDIR`, `/tmp`, and `/var/folders` remain
writable by design for compiler and `git` scratch files).

## License

Apache-2.0. See [`package.json`](./package.json).