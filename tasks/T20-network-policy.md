# T20 — Network policy and allowlist

**Goal:** deny-by-default egress in full-auto with a config allowlist (§298).

**Why:** the exfiltration row of the §308 threat table has no mitigation today. Verified:
zero hits for `allowlist` or `egress` in `src/`.

**Acceptance criteria:** `curl` to a non-allowlisted host fails in full-auto;
`allow_hosts` is documented in `config.example.toml`; allowlist reload semantics stated.

**Dependencies:** T18, T19. **Size:** M.
