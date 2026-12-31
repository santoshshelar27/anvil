# T29 — /init docs generator

**Goal:** `/init` writing a starter `AGENTS.md` from the repo's shape.

**Why:** P4 §401; `AGENTS.md` is already read by `buildSystemPrompt`.

**Acceptance criteria:** `/init` in a repo with no `AGENTS.md` writes one; refuses to
clobber without confirmation.

**Dependencies:** none. **Size:** S.
