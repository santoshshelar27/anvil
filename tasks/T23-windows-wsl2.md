# T23 — Windows CI job and WSL2 doc

**Goal:** a `windows-latest` CI job running `bun test`, plus a WSL2 README section.

**Why:** §296/§400; `resolveShell` and the CRLF path in `runEdit` are code-reviewed but
never CI-tested.

**Acceptance criteria:** the suite is green on Windows, or failures are listed as known
gaps; the README states the tested/untested split.

**Dependencies:** a GitHub remote (shared with T27). **Size:** S.
