# T19 — Linux bubblewrap executor

**Goal:** the Linux equivalent of T18 via bubblewrap (Landlock+seccomp as a stretch).

**Why:** §292/§400; macOS-only sandboxing leaves Linux users unprotected, and CI runs on
`ubuntu-latest`.

**Acceptance criteria:** the same policy assertions as T18 pass on `ubuntu-latest`; a
graceful message when the mechanism is unavailable.

**Dependencies:** T18. **Size:** L.
