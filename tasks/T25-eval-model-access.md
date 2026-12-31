# T25 — Provision eval model access

**Goal:** obtain an API key or a local GPU server so `bun run eval` and
`bun run injection` can actually run.

**Why:** P1's ≥70%/≥40%, and the P2 retention and injection gates, are all unmeasured
without one.

**Acceptance criteria:** a documented way to run the eval (env var or config) with no key
committed; a first recorded result lands in T07's JSONL.

**Dependencies:** **blocked on a key or hardware.** **Size:** S.
