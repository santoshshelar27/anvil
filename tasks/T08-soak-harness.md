# T08 — Scripted soak harness

**Goal:** `scripts/soak.ts` — a scripted long session against a stubbed
`globalThis.fetch`, with `--minutes N`, reporting RSS over time, turn count, compaction
count, and errors.

**Why:** §389/§399's 8-hour soak. A real 8-hour model run is impractical; stubbing fetch
is the established pattern (`test/safety.test.ts:213`, `test/compaction.test.ts:50`,
`test/agents.test.ts:99`), so this needs no API key and no server.

**Acceptance criteria:** exits 0 on a clean run, non-zero on unbounded RSS growth
(threshold configurable); a `--fast` mode under a minute for CI; follows
`scripts/retention.ts`'s arg/progress/summary/exit shape; the header states the limit —
this measures memory and loop behaviour, not model quality.

**Dependencies:** none. **Size:** L.
