# T06 — End-to-end resume and fork test

**Goal:** drive resume and fork end to end through `runTurn` with a stubbed gateway.

**Why:** §398's gate was never exercised e2e; `test/session.test.ts` only unit-tests
`rebuildMessages`.

**Acceptance criteria:** two `runTurn` runs on the same session id where the second sees
the first's history; a fork diverges without mutating the original; reuses the
`globalThis.fetch` stub pattern from `test/safety.test.ts:213`.

**Dependencies:** T04, T05. **Size:** S.
