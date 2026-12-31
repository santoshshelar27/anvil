# T13 — Timeouts and abort wiring for non-bash tools

**Goal:** give `read`, `glob`, `grep`, `ls` a timeout and make them honour `ctx.signal`.

**Why:** verified — `ctx.signal` appears in `src/tools.ts` only at lines 275/276/290,
inside the bash tool. So ESC cannot interrupt a `grep` over a large tree; §304's kill
switch is only true for bash.

**Acceptance criteria:** aborting mid-`grep` returns "interrupted by user" instead of
hanging; a pathological glob times out with a model-visible error; existing tool tests
unaffected.

**Dependencies:** none. **Size:** M.
