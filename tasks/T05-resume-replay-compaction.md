# T05 — Replay compaction summary on resume

**Goal:** make `rebuildMessages` (`src/session.ts:83`) replay a `compaction` event as the
summary message instead of dropping it.

**Why:** verified — `rebuildMessages` branches only on `user`, `assistant`, and
`tool_result`. Resuming a compacted session replays the whole pre-compact transcript and
discards the summary, re-triggering compaction on turn one.

**Acceptance criteria:** a session with a `compaction` event resumes to
`[summary, ...tail]`; one without is unchanged; the round-trip test still passes.

**Dependencies:** none. **Size:** S.
