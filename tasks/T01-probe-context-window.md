# T01 — Probe model context window on startup

**Goal:** call `probeModel` (`src/gateway.ts:285`) from `src/index.ts` at startup when
`cfg.provider.context_window` is unset, and store the result.

**Why:** `src/loop.ts:233` gates auto-compaction on
`usage.prompt_tokens >= 0.85 * cfg.provider.context_window`, and `context_window` is only
ever set by config (`src/config.ts:55`). `probeModel` has **zero callers** — verified.
Auto-compaction is therefore silently off by default, which makes every P2 compaction
claim conditional on a configuration most users never have.

**Acceptance criteria:** with `--base-url` at a server exposing `/v1/models` and no
`context_window` in config, a session crossing 85% compacts with no config edit. One new
test asserts the probe applies only when the value is unset (an explicit config wins).

**Dependencies:** none. **Size:** S.
