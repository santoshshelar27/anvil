# T18 — macOS Seatbelt executor

**Goal:** an executor running approved `bash` under `sandbox-exec` with a
workspace-write, network-deny profile, plus the logged "run outside sandbox with
approval" escalation from §298.

**Why:** the structural P3 fix. It supersedes regex guardrail hardening and closes the
symlink-swap TOCTOU noted at `src/util.ts:183`. Verified: zero hits for seatbelt,
`sandbox-exec`, landlock, or bubblewrap in `src/`.

**Acceptance criteria:** `--sandbox workspace` blocks a write outside cwd and a network
call at the OS level; escalation is logged, never silent; the "no OS sandbox yet" note at
`src/index.ts:284` is removed; full-auto sign-off becomes possible.

**Dependencies:** none, but blocks T17, T19, T20. **Size:** L.
