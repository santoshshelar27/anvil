# T28 — Guard README test-count drift

**Goal:** a test asserting the test count in README's Development section matches
`bun test`'s total.

**Why:** the count is hand-maintained and will drift (it has been updated twice this
session by hand).

**Acceptance criteria:** editing the README number without the suite fails the test, or
the count is dropped in favour of the command.

**Dependencies:** none. **Size:** S.
