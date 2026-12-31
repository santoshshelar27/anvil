# T04 — Session fork

**Goal:** `/fork` in the REPL and `--fork` on the CLI, copying a session's JSONL to a new
id and continuing there.

**Why:** §398's "clean resume/fork". Fork does not exist — `fork` appears in `src/` only
inside the "fork bomb" `HARD_DENY` regex, verified. Only `-c`/`--session` resume exists.

**Acceptance criteria:** `/fork` creates `<newid>.jsonl` with the source's events, the
REPL continues there, and the original is untouched; `--fork` does the same headless;
`test/session.test.ts` covers copy plus independent append.

**Dependencies:** none. **Size:** M.
