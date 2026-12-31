# T12 — MCP interop against 3 real servers

**Goal:** `scripts/mcp-interop.ts` spawning three real stdio MCP servers (e.g.
`@modelcontextprotocol/server-everything`, `server-filesystem`, one more), asserting
`tools/list` and one `tools/call` each.

**Why:** §399's "MCP interop with ≥3 popular servers"; only `test/fake-mcp-server.ts`
exists, which proves nothing about real servers.

**Acceptance criteria:** three servers named in the output with pass/fail each; known v1
gaps (no HTTP transport, no pagination, server→client requests rejected) listed in the
README.

**Dependencies:** `npx` + network at run time — not CI-able offline. **Size:** M.
