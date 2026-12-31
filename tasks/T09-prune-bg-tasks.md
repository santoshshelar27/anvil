# T09 — Prune the background task registry

**Goal:** prune finished entries from `bgTasks` (`src/tools.ts:297`), keeping the most
recent N.

**Why:** verified — `bgTasks.push(task)` at `src/tools.ts:243` with no prune anywhere.
Each completed background task retains up to 64 KB forever; unbounded under the soak gate.

**Acceptance criteria:** after N completions the registry is bounded; `bash_output` on a
pruned id returns the existing "no background task" error; running tasks are never pruned.

**Dependencies:** T08. **Size:** S.
