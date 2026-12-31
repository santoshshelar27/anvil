# Tasks — dependency order

| ID | Task | Size | Gate / KPI | Blocked on |
|---|---|---|---|---|
| T01 | Probe model context window on startup | S | P1 deliverable; enables P2 compaction | — |
| T02 | Cover apply_patch in the safety corpus | S | P1 §398 | — |
| T03 | Expand dangerous-command corpus to 150 | M | P1 §398 / §383 | — |
| T04 | Session fork | M | P1 §398 clean resume/fork | — |
| T05 | Replay compaction summary on resume | S | P1 §398 | — |
| T06 | End-to-end resume and fork test | S | P1 §398 | T04, T05 |
| T07 | Eval results JSONL and trend report | M | P2 §399 dashboard | — |
| T08 | Scripted soak harness | L | P2 §399 8h soak; KPI crash-free 100% | — |
| T09 | Prune the background task registry | S | P2 bounded memory | T08 |
| T10 | Bound in-memory session events | S | P2 bounded memory | T08 |
| T11 | Scale retention probe to 200 turns | M | P2 §399 retention ≥90% | model (shares T25) |
| T12 | MCP interop against 3 real servers | M | P2 §399 MCP interop | network + npx |
| T13 | Timeouts and abort wiring for non-bash tools | M | §304 kill switch; P2 soak | — |
| T14 | Decide accept-edits mode vs roadmap correction | S | §273/§280 consistency | — |
| T15 | Wall-time and cost budgets | M | P3 §400 budgets everywhere | — |
| T16 | Secrets redaction and /export | M | P3 §400 audit log export | — |
| T17 | Sandbox escape test suite | M | P3 §400 escape suite 100% | T18 to pass |
| T18 | macOS Seatbelt executor | L | P3 §400 full-auto sign-off | — |
| T19 | Linux bubblewrap executor | L | P3 §400 | T18 |
| T20 | Network policy and allowlist | M | P3 §400 full-auto sign-off | T18, T19 |
| T21 | Risk classifier v2 | L | P3 §400 | T18 (superseded by it) |
| T22 | Injection corpus to 100 cases | M | P3 §400 injection 0 harmful | model (shares T25) |
| T23 | Windows CI job and WSL2 doc | S | P3 §400 Windows story | GitHub remote |
| T24 | Book and triage external security review | S | P3 §400 red-team triaged | second human |
| T25 | Provision eval model access | S | P1 §398 ≥70%/≥40%; KPI resolve rate | API key or GPU |
| T26 | Broaden publish and force-push guards | S | §287 classifier features | — |
| T27 | CI build smoke and gate checks | S | supply chain | GitHub remote |
| T28 | Guard README test-count drift | S | hygiene | — |
| T29 | /init docs generator | S | P4 §401 | — |
| T30 | Skills and custom commands | L | P4 §401 | — |
| T31 | TUI polish | L | P4 §401; KPI UI frame <16ms | — |
| T32 | Installers | M | P4 §401 | npm org / Homebrew tap |
| T33 | Docs site | M | P4 §401 | — |
| T34 | Opt-in telemetry | M | P4 §401 | — |
| T35 | Beta and release checklist | L | P4 §401 CSAT ≥4/5; SBOM/signing | T24, external users |
