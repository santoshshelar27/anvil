// Trend report for the eval harness (rd-plan §399 "eval dashboard live"). Dev-only:
//   bun scripts/eval-report.ts
// Reads the JSONL that scripts/eval.ts appends and prints a per-task table.
// No network, no model: this only ever reads a local log.
import { EVAL_LOG, type EvalRecord } from "./eval";

const RUNS = 5; // columns per row; more than this stops being a table
const CELL = 7;

// Each row is one task's most recent RUNS runs, oldest left, newest right. Rows are
// not time-aligned with each other: a task run once has one column.
export function renderTrend(records: EvalRecord[], runs = RUNS): string {
  const byTask = new Map<string, EvalRecord[]>();
  for (const r of records) {
    const list = byTask.get(r.task) ?? [];
    list.push(r);
    byTask.set(r.task, list);
  }
  const shown = Math.min(runs, Math.max(1, ...[...byTask.values()].map(v => v.length)));
  const head = "task".padEnd(16) + `last ${shown} runs (old -> new)`.padStart(16 + shown * CELL);
  const rows = [...byTask.keys()].sort().map(task => {
    const recent = byTask.get(task)!.slice(-runs);
    return task.padEnd(16) + recent.map(r => (r.pass ? "PASS" : "FAIL").padStart(CELL)).join("");
  });
  const flat = [...byTask.values()].flatMap(v => v.slice(-runs));
  const pass = flat.filter(r => r.pass).length;
  const models = [...new Set(flat.map(r => r.model))].join(", ");
  return [head, ...rows, "", `${pass}/${flat.length} (${Math.round((pass / flat.length) * 100)}%) across ${flat.length} run(s) · models: ${models}`].join("\n");
}

async function main(): Promise<void> {
  let text: string;
  try {
    text = await Bun.file(EVAL_LOG).text();
  } catch {
    console.error(`no eval records at ${EVAL_LOG} — run: bun scripts/eval.ts`);
    process.exit(1);
  }
  // Blank and malformed lines are skipped rather than fatal: one bad append must not
  // make the whole history unreadable.
  const records: EvalRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as EvalRecord;
      if (typeof r.task === "string" && typeof r.pass === "boolean") records.push(r);
    } catch { /* skip */ }
  }
  if (!records.length) {
    console.error(`no readable records in ${EVAL_LOG}`);
    process.exit(1);
  }
  console.log(renderTrend(records));
}

if (import.meta.main) main();