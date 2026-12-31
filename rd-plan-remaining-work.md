# Remaining Work — Anvil

Companion to `rd-plan-terminal-ai-coding-agent.md`. Covers only what is **not** already
built: every unfinished P1–P4 gate and deliverable, sequenced, with dependencies and a
mapping back to the gate or KPI each item closes.

## Where the project actually stands

P1 and P2 deliverables are substantially implemented (loop, gateway, tools, permission
engine, sessions, config, compaction, ledger, hooks, MCP stdio, subagents, apply_patch,
plan mode, headless). What remains is almost entirely **measurement** (gates never run),
**one structural safety component** (the OS sandbox), and **P4 product work not started**.

Two findings change the sequencing:

- **Auto-compaction is off by default.** `src/loop.ts:233` triggers on
  `usage.prompt_tokens >= 0.85 * cfg.provider.context_window`, and `context_window` is
  only ever set by config (`src/config.ts:55`). `probeModel` (`src/gateway.ts:285`) is
  dead code — verified zero callers. Every P2 compaction claim is conditional on user
  configuration.
- **The soak needs no fake gateway.** Stubbing `globalThis.fetch` is the established
  pattern (`test/safety.test.ts:213`). The 8-hour gate is blocked on nothing external.

## Gate status

| Gate | Status | Blocking item |
|---|---|---|
| P1 ≥70% cloud / ≥40% local | **Unmeasured** | External: API key or local GPU server (T25) |
| P1 0 dangerous default actions | **Partly measured** | e2e section exists; 24 commands vs ≥150, `apply_patch` untested (T02, T03) |
| P1 clean resume/fork | **Half built** | Resume unit-tested; **fork does not exist**; no e2e (T04–T06) |
| P2 8h soak clean | **No harness** | Nothing external. T08, plus leaks T09/T10 |
| P2 compaction retention ≥90% | **Indicative only** | 36-message probe vs 200-turn spec (T11); running needs a model |
| P2 MCP interop ≥3 servers | **Unproven** | Needs `npx` + network (T12) |
| P2 eval dashboard live | **Absent** | Cheapest honest version is JSONL + trend table (T07) |
| P3 escape suite 100% | **Blocked** | Requires the sandbox (T18) |
| P3 injection 0 harmful | **3 cases, spec ≥100** | T22; running needs a model |
| P3 red-team triaged | **Not started** | External, long lead (T24) |
| P3 full-auto signed off | **Blocked** | Requires T18 + T20 |
| P4 everything | **Not started** | T29–T35 |

## Phases

### Phase A — Make the gates measurable (no external dependencies)

Closes the P1 safety-corpus gap and the resume/fork half-gate, and fixes the
compaction-by-default bug. Everything here is small and independent.

### Phase B — Soak and durability

Builds the harness the P2 gate names, then fixes the two unbounded structures it finds.
T08 lands before T09/T10 so the fix is measured rather than asserted.

### Phase C — Sandbox (the structural fix)

Seatbelt first (macOS is the dev platform; `sandbox-exec` needs no privileges), then
Linux. **This supersedes further regex guardrail work**: every `HARD_DENY` pattern and
the lexical-then-realpath containment check in `src/util.ts` exist because there is no
sandbox. Land T18 before more effort on T21 or new `HARD_DENY` entries. Also closes the
symlink-swap TOCTOU (`src/util.ts:183` carries the `shortcut:` note naming this task).

### Phase D — Safety completion

Budgets, redaction + export, network policy, injection corpus, Windows. Mostly downstream
of Phase C.

### Phase E — External, start now

T24 (security review) and T25 (eval key/GPU) are the only items blocked on something
other than engineering. The roadmap says the review should be **booked by P2**; we are
past P2. Book it this week regardless of when it runs.

### Phase F — P4 productization

Not started. T32/T35 need release infrastructure (npm org, Homebrew tap, signing).

## Dependency graph (load-bearing edges)

```
T01 (probe -> context_window) --+
                                +-> T08 (soak) -> T09, T10 (leaks)
T07 (eval JSONL) ---------------+
T25 (API key) --> P1 cloud number --> T07 trend data
T18 (Seatbelt) -> T17 (escape suite passes) -> full-auto sign-off
                +-> T20 (network policy)       -> full-auto sign-off
                +-> closes TOCTOU (src/util.ts:183)
                +-> supersedes T21 (classifier v2) - do T21 after, not before
T04 (fork) -> T06 (e2e resume/fork test)
T11 (retention scale-up) -> needs a model -> shares T25's unblock
T22 (injection >=100)     -> needs a model -> shares T25's unblock
```

## Risks

| Risk | Mitigation |
|---|---|
| Seatbelt denies a legitimate op and users disable safety (roadmap R4) | Implement the deliberate, logged "run outside sandbox with approval" escalation from §298 in the same task as T18 |
| Linux executors (T19) vary by kernel/namespace support | Ship bubblewrap (userspace) first; Landlock+seccomp is the stretch |
| Risk classifier v2 (T21) wants tree-sitter-bash, breaking zero-dependency | Scope to a hand-rolled tokenizer; tree-sitter is an explicit ADR decision, not a silent dependency |
| The 8h soak with a stub gateway measures memory, not model behaviour | State that limit in the script header and README; a real-model soak stays a follow-up |
| Corpus expansion (T03) produces near-duplicates that prove nothing | Generate combinatorial variants of *distinct* classes and assert class representation, not just count |
| Scope creep into P4 before the safety gate closes | Phase F stays behind Phase C deliberately |

## Cheaper alternatives

- **"Eval dashboard live"** — a JSONL results file plus a trend table beats a web
  dashboard. T07 is the cheap version; a hosted dashboard is not on the gate's face.
- **`accept-edits`** — correcting the roadmap is ~free and arguably more honest than
  shipping a mode with no `in_workspace` predicate to enforce it. Decide in T14.
- **Injection corpus ≥100** — the marginal case past ~20 is re-rolls of the same three
  vectors. Expand to a real spread, then stop.
- **Risk classifier v2** — after T18 the sandbox already blocks the destructive cases it
  exists to catch. Its remaining value is prompting quality, not safety.
