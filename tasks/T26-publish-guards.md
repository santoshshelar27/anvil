# T26 — Broaden publish and force-push guards

**Goal:** broaden the publish/force-push guards beyond `npm publish`/`pip upload`/`twine`
and force-push to main.

**Why:** coverage is single-vendor today (`src/tools.ts:34-35`).

**Acceptance criteria:** `cargo publish`, `gem push`, `docker push`, `gh release create`,
and force-push to any branch are blocked or reviewed; each has a corpus case from T03.

**Dependencies:** lands with T03. **Size:** S.
