# T15 — Wall-time and cost budgets

**Goal:** add `max_wall_time_min` and `max_cost_usd` to config and enforce both in
`runTurn` alongside `max_turns`.

**Why:** P3's "budgets everywhere" (§400); only a turn count exists and `src/config.ts:73`
parses only `budgets.max_turns`.

**Acceptance criteria:** tripping either returns `status: "budget"`, persists state, and
prints a resume hint (§182); `config.example.toml` documents both; cost uses
`estimateCost`.

**Dependencies:** none. **Size:** M.
