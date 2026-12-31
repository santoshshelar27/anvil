# T10 — Bound in-memory session events

**Goal:** stop `Session.events` (`src/session.ts:20`) growing unbounded in memory now that
the JSONL file is the record.

**Why:** same soak gate; the array is append-only and never trimmed.

**Acceptance criteria:** a long session's heap stays flat; anything still reading `events`
in memory either works or reads from disk.

**Dependencies:** T08. **Size:** S.
