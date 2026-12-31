# T11 — Scale retention probe to 200 turns

**Goal:** extend `makeFacts()` (`scripts/retention.ts:51`) beyond the 20-entry `WORDS` cap
(`scripts/retention.ts:11`) so `--rounds` produces a 200-turn transcript, and make the
default match the spec.

**Why:** §385/§399 specify 200 turns; today the probe runs ~36 messages and plants ≤20
facts regardless of `--rounds`, because `WORDS` caps it.

**Acceptance criteria:** `--rounds 67` yields ~200 messages with ≥100 distinct at-risk
facts; `test/retention.test.ts` non-vacuity checks still hold at scale.

**Dependencies:** shares T25's model access to actually run. **Size:** M.
