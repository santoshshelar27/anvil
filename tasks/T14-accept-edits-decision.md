# T14 — Decide accept-edits mode vs roadmap correction

**Goal:** decide between implementing `accept-edits` or correcting §273/§280 of the
roadmap.

**Why:** `src/types.ts:49` defines only `"default" | "plan" | "full-auto"`, yet §273
defines `accept-edits` and §280's decision flow references an `in_workspace` condition
that appears nowhere in `src/`. Shipping the mode means inventing the predicate §280
assumes.

**Acceptance criteria:** a written decision with one-line rationale in the roadmap, or a
task in `src/permissions.ts`; if implemented, `evaluate()` gains the `ACCEPT_EDITS`
branch and `test/permissions.test.ts` covers it.

**Dependencies:** none. **Size:** S.
