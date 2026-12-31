# T07 — Eval results JSONL and trend report

**Goal:** have `scripts/eval.ts` append one JSONL record per run to `~/.anvil/evals/`,
plus `scripts/eval-report.ts` printing a per-task trend table.

**Why:** §399's "eval dashboard live". The cheapest honest version — no web UI. Note
`eval.ts` is already dry-runnable offline (`--list` works; all 10 verifiers run offline
per `test/eval.test.ts`); what is missing is a durable record of results.

**Acceptance criteria:** records carry model, date, pass/fail, turns, secs; the report
prints ≥2 runs side by side; both documented; no network.

**Dependencies:** none. **Size:** M.
