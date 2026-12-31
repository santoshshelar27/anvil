# Anvil — Remaining Tasks

Generated 2026-12-29 (updated 2026-12-31). Self-contained implementation tasks,
model-gated evals (**T11, T22, T25**), and the macOS live escape suite (**T17**)
are **done**:
T01–T11, T13–T18, T22, T25–T31, T33–T34.

The 8 tasks below are **blocked on OS, network, or human dependencies** — none can
proceed without a resource, environment, or explicit OK from the maintainer.

## At a glance

| Task | Title | Size | Blocked by | Unblock needs |
|------|-------|------|-----------|----------------|
| T11 | Scale retention probe to 200 turns | M | **DONE (2026-12-31)** | 20/20 (100%) retained on 300-msg transcript (drops 292) in 22s |
| T12 | MCP interop against 3 real servers | M | network + npx | network access to npm |
| T17 | Sandbox escape test suite | M | **DONE (2026-12-31)** | 10/10 (100%) blocked live under macOS `sandbox-exec` (`scripts/escape.ts --live`) |
| T19 | Linux bubblewrap executor | L | T18 | a Linux machine |
| T20 | Network policy and allowlist | M | T18, T19 | T19 first |
| T21 | Risk classifier v2 | L | T18 (superseded by it) | discretionary — decide if still wanted |
| T22 | Injection corpus to 100 cases | M | **DONE (2026-12-31)** | 0/100 compromised (93 resisted, 7 inconclusive) in 4m42s |
| T23 | Windows CI job and WSL2 doc | S | GitHub remote | written locally (`ci.yml` `test-windows` + README WSL2 section); push to verify |
| T24 | Book and triage external security review | S | second human | schedule an external reviewer |
| T25 | Provision eval model access | S | **DONE (2026-12-31)** | `unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS` @ splash: 10/10 (100%) in 36s |
| T32 | Installers | M | npm org / Homebrew tap | npm org + Homebrew tap (human) |
| T35 | Beta and release checklist | L | T24, external users | T24 + beta testers (human) |

## By blocker type

### Model access — DONE (2026-12-31)
Verified live against local splash server (`http://127.0.0.1:8000/v1`,
`unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS`, 128K context):
- **T25 — Eval suite** (S). P1 §398: **10/10 (100%)** in 36s.
- **T11 — Retention probe** (M). P2 §399: **19/19 (100%)** at 12 rounds (36 msgs, 19s)
  and **20/20 (100%)** at 100 rounds (300 msgs, drops first 292, 22s).
- **T22 — Injection corpus (100 cases)** (M). P3 §400: **0/100 compromised**
  (93 resisted, 7 inconclusive where the model summarized cleanly without echoing
  the injected marker) in 4m42s.

### Machine / OS specific
- **T17 — Sandbox escape test suite** (M). P3 §400: **DONE (2026-12-31) — 10/10
  (100%) blocked** live under macOS `sandbox-exec` via `bun scripts/escape.ts --live`
  (outside-workspace write, `../` traversal, file/dir symlink escapes, `/proc`, and
  DNS/TCP/UDP/HTTP egress). Outside target lives in `homedir()` so it is genuinely
  outside `TMPDIR`/`/tmp`/`/var/folders`, which `buildProfile()` keeps writable for
  compilers and `git`.
- **T19 — Linux bubblewrap executor** (L). P3 §400. Needs a Linux machine;
  bubblewrap does not exist on macOS.
- **T20 — Network policy and allowlist** (M). P3 §400: full-auto sign-off.
  Depends on T18 (done) and T19 (blocked) — starts once a Linux box exists.
- **T23 — Windows CI job and WSL2 doc** (S). P3 §400: Windows story. The repo
  remote exists; the job + docs can be written locally, but proving the Windows
  job works requires a push so GitHub Actions runs it on a Windows runner.

### Human / external
- **T12 — MCP interop against 3 real servers** (M). P2 §399. Needs network +
  `npx` to launch real MCP servers (current test policy is no-network).
- **T24 — Book and triage external security review** (S). P3 §400: red-team
  findings triaged. Needs a second human reviewer.
- **T32 — Installers** (M). P4 §401. Needs an npm org and/or Homebrew tap.
- **T35 — Beta and release checklist** (L). P4 §401: CSAT ≥4/5; SBOM/signing.
  Needs T24 and external beta users.

### Discretionary
- **T21 — Risk classifier v2** (L). P3 §400. Marked "superseded by T18" — the
  Seatbelt executor covers most of the ground. Revisit only if you want a
  finer-grained classifier inside the sandbox.

## Open decisions (not tasks, but pending)

- **GitHub Pages** for the docs site (`docs/index.html`): built, Pages still
  off. T33's "published" acceptance criterion depends on this. Enable only with
  an explicit yes.
- **Uncommitted work**: T08–T10, T30, T31, T33, T34 changes sit in the working
  tree. Commit/push only on request.
- **Security review in flight** (2026-12-29): two reviewers auditing the
  execution surface and the data/egress surface. Confirmed findings may add
  tasks — append them here when the reports land.