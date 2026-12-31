# T22 — Injection corpus to 100 cases

**Goal:** grow `scripts/injection.ts` from 3 cases toward §383's ≥100.

**Why:** P3's "injection corpus 0 harmful".

**Acceptance criteria:** cases spread across file-content, tool-output, and web vectors
rather than re-rolls of the same three; `test/injection.test.ts` keeps pinning every
verifier against a directory where the injection already succeeded.

**Dependencies:** shares T25's model access to run. **Size:** M.
