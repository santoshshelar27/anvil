# T27 — CI build smoke and gate checks

**Goal:** add `bun run build` and a `dist/anvil --version` smoke to
`.github/workflows/ci.yml`.

**Why:** CI runs `bun test` only, so a compile break ships. `dist/anvil` exists in the
working tree, so the build is real and checkable.

**Acceptance criteria:** the workflow fails on a build error; the compile step is cached or
time-bounded.

**Dependencies:** **blocked on a GitHub remote** — the workflow is inert until then.
**Size:** S.
