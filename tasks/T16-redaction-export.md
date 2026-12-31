# T16 — Secrets redaction and /export

**Goal:** redact secrets on session write (§300) and add `/export` producing Markdown
(§328).

**Why:** P3's "audit log export". Transcripts are written verbatim, so pushing `~/.anvil/`
leaks whatever the agent saw.

**Acceptance criteria:** an `sk-`-shaped string in tool output never reaches the JSONL;
`/export` writes readable Markdown; an exported session contains no credential.

**Dependencies:** none, but after T10 so the export reads a bounded source. **Size:** M.
