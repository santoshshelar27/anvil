# T17 — Sandbox escape test suite

**Goal:** `test/escape.test.ts` (or `scripts/escape.ts`) covering symlink escape, `/proc`
tricks, and DNS/tunnel attempts.

**Why:** §400's "escape suite 100% blocked". Without a sandbox these assert guardrails
only, not OS enforcement.

**Acceptance criteria:** every case reports blocked/unblocked; pre-T18 the suite documents
which cases only the sandbox can close rather than silently passing.

**Dependencies:** T18 for a genuine 100%. **Size:** M.
