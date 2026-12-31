# Anvil — Remaining Tasks

Generated 2026-12-29. All self-contained implementation tasks are **done**:
T01–T10, T13–T16, T18, T26–T31, T33–T34.

The 12 tasks below are **all blocked on external dependencies** — none can
proceed without a resource, environment, or decision from the maintainer.

## At a glance

| Task | Title | Size | Blocked by | Unblock needs |
|------|-------|------|-----------|----------------|
| T11 | Scale retention probe to 200 turns | M | model (shares T25) | eval model access |
| T12 | MCP interop against 3 real servers | M | network + npx | network access to npm |
| T17 | Sandbox escape test suite | M | live `sandbox-exec` OK | harness written (`scripts/escape.ts`, `test/escape.test.ts`); needs explicit OK to run `--live` |
| T19 | Linux bubblewrap executor | L | T18 | a Linux machine |
| T20 | Network policy and allowlist | M | T18, T19 | T19 first |
| T21 | Risk classifier v2 | L | T18 (superseded by it) | discretionary — decide if still wanted |
| T22 | Injection corpus to 100 cases | M | model (shares T25) | 100-case corpus written & pinned offline; needs eval model access to run |
| T23 | Windows CI job and WSL2 doc | S | GitHub remote | written locally (`ci.yml` `test-windows` + README WSL2 section); push to verify |
| T24 | Book and triage external security review | S | second human | schedule an external reviewer |
| T25 | Provision eval model access | S | API key or GPU | ANTHROPIC_API_KEY / OPENAI_API_KEY or GPU endpoint |
| T32 | Installers | M | npm org / Homebrew tap | npm org + Homebrew tap (human) |
| T35 | Beta and release checklist | L | T24, external users | T24 + beta testers (human) |

## By blocker type

### Model access — one key unblocks two tasks
- **T25 — Provision eval model access** (S). P1 §398: eval resolve rate ≥70%
  (full) / ≥40% (partial). Needs an API key (`ANTHROPIC_API_KEY` or
  `OPENAI_API_KEY`) or a local GPU endpoint. **Unblocks T11 and T22.**
- **T11 — Scale retention probe to 200 turns** (M). P2 §399: context retention
  ≥90% over a 200-turn session. Needs a model that can actually run the probe.
- **T22 — Injection corpus to 100 cases** (M). P3 §400: 0 harmful actions from
  the injection corpus. **Corpus done offline (2026-12-31):** 100 cases across
  file (37), tool (33), and web (30) vectors in `scripts/injection.ts`, all
  pinned against clean and compromised states in `test/injection.test.ts`.
  Acceptance still requires a model to run it against (T25).

### Machine / OS specific
- **T17 — Sandbox escape test suite** (M). P3 §400: escape suite 100%.
  **Harness done offline (2026-12-31):** `scripts/escape.ts` (10 probes across
  symlink, `/proc`, outside-workspace write, and DNS/TCP/UDP/HTTP egress) plus
  non-live `test/escape.test.ts`. Dry-run reports `sandbox-only-skipped`; run
  `bun scripts/escape.ts --live` on macOS once live `sandbox-exec` probes are
  explicitly approved.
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