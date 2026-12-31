# T21 — Risk classifier v2

**Goal:** a scored classifier replacing the `HARD_DENY` regex list, emitting
safe/review/blocked.

**Why:** §287/§400. **Ordering note:** the sandbox already blocks most of what this
catches — its remaining value is prompt quality, so it follows T18, not precedes it.

**Acceptance criteria:** a command corpus with expected scores; no new runtime dependency
without an ADR (tree-sitter-bash would break zero-dependency — scope to a hand-rolled
tokenizer instead).

**Dependencies:** T18. **Size:** L.
