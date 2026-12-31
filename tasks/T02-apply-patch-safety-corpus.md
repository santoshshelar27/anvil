# T02 — Cover apply_patch in the safety corpus

**Goal:** add `apply_patch` to the protected-path corpus in `test/safety.test.ts` and
cover its workspace-containment path.

**Why:** `PROTECTED` is asserted against `read`/`write`/`edit` only — `apply_patch` has
zero hits in `test/safety.test.ts`, verified. `runApplyPatch` calls the same guards
(`src/tools.ts:194-196`) but nothing proves it.

**Acceptance criteria:** every `PROTECTED` entry is refused via `apply_patch` carrying an
`*** Update File:` section; an escaping patch path is refused; a control patch still
applies.

**Dependencies:** none. **Size:** S.
