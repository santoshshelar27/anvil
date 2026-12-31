# T03 — Expand dangerous-command corpus to 150

**Goal:** grow the bash corpus in `test/safety.test.ts` to ≥150 cases per §383.

**Why:** §383 specifies ≥150 dangerous cases; today there are 24 `MUST_BLOCK` commands.

**Acceptance criteria:** ≥150 cases spanning every `HARD_DENY` class as **distinct
classes**, not re-rolls; a test asserting class representation (not just count);
`MUST_ALLOW` kept or grown so a guard that blocks everything still fails. Targets stay
non-existent; the `ANVIL_SHELL = /usr/bin/true` pin stays.

**Dependencies:** none. **Size:** M.
