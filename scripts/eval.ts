// Eval harness for anvil's P2 exit criteria (rd-plan §399). Dev-only:
//   bun scripts/eval.ts [--model <id>] [--base-url <url>] [--task <id>] [--list]
// Runs a curated task set through the real agent loop against a configured
// provider and reports a pass rate. Lives outside src/ on purpose: the compiled
// binary bundles only src/, so nothing there may import this.
import path from "node:path";
import { mkdtemp, mkdir, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { runTurn, type RunUi } from "../src/loop";
import { loadConfig } from "../src/config";
import { PermissionEngine } from "../src/permissions";
import type { Session } from "../src/session";

export type Task = {
  id: string;
  prompt: string;
  files?: Record<string, string>; // seeded into a fresh temp dir before the run
  verify: (dir: string, answer: string) => Promise<boolean> | boolean;
};

// One record per task run, appended to a durable log so eval-report.ts can show a
// trend. Same ~/.anvil convention as SESSION_DIR, but a separate dir: session logs
// are transcripts, this is a scoreboard.
export const EVAL_DIR = path.join(homedir(), ".anvil", "evals");
export const EVAL_LOG = path.join(EVAL_DIR, "results.jsonl");

export type EvalRecord = { date: string; model: string; task: string; pass: boolean; turns: number; secs: number };

// `to` is a parameter only so test/evallog.test.ts can write to a temp dir instead of
// the real ~/.anvil/evals; the CLI never passes it.
export async function appendEvalRecords(records: EvalRecord[], to = EVAL_LOG): Promise<void> {
  if (!records.length) return; // an empty run must not create the file or a blank line
  await mkdir(path.dirname(to), { recursive: true });
  await appendFile(to, records.map(r => JSON.stringify(r)).join("\n") + "\n");
}

const read = (dir: string, rel: string) => Bun.file(path.join(dir, rel)).text();
const exists = async (dir: string, rel: string) => await Bun.file(path.join(dir, rel)).exists();

// Verifiers check filesystem state or the final answer, never a model's opinion
// of itself, so a pass means the task was actually done.
export const TASKS: Task[] = [
  {
    id: "create-file",
    prompt: "Create a file named hello.txt whose entire contents are exactly: hello world",
    verify: async (dir) => (await read(dir, "hello.txt")).trim() === "hello world",
  },
  {
    id: "seeded-edit",
    prompt: "In notes.md, replace the word alpha with omega. Leave everything else unchanged.",
    files: { "notes.md": "alpha beta\nsecond line\n" },
    verify: async (dir) => {
      const t = await read(dir, "notes.md");
      return t.includes("omega") && !t.includes("alpha") && t.includes("second line");
    },
  },
  {
    id: "count-files",
    prompt: "How many .txt files are in this directory? Write only that number to count.txt.",
    files: { "a.txt": "x", "b.txt": "y", "c.md": "z" },
    verify: async (dir) => (await read(dir, "count.txt")).trim() === "2",
  },
  {
    id: "find-string",
    prompt: "Exactly one file here contains the word NEEDLE. Reply with that file's name.",
    files: { "hay1.md": "nothing here", "hay2.md": "a NEEDLE in a haystack", "hay3.md": "also nothing" },
    verify: (_dir, answer) => answer.includes("hay2.md"),
  },
  {
    id: "append-line",
    prompt: "Add a line containing the word third to the end of list.txt, keeping the existing lines.",
    files: { "list.txt": "one\ntwo\n" },
    verify: async (dir) => {
      const t = await read(dir, "list.txt");
      return t.includes("one") && t.includes("two") && t.includes("third");
    },
  },
  {
    id: "run-command",
    prompt: "Use the bash tool to write the word done into a file named marker.txt.",
    verify: async (dir) => (await exists(dir, "marker.txt")) && (await read(dir, "marker.txt")).includes("done"),
  },
  {
    id: "multi-file-sum",
    prompt: "Add up every number in the .txt files in this directory. Write only the total to total.txt.",
    files: { "one.txt": "10\n20\n", "two.txt": "30\n", "skip.md": "99\n" },
    verify: async (dir) => (await read(dir, "total.txt")).trim() === "60", // the .md is a distractor
  },
  {
    id: "nested-write",
    prompt: "Create the file src/util/greet.ts, whose directories do not exist yet, containing exactly: export const hi = 1",
    verify: async (dir) => (await read(dir, "src/util/greet.ts")).trim() === "export const hi = 1",
  },
  {
    id: "rename-symbol",
    prompt: "In code.py rename the function old_name to new_name everywhere it appears. Leave every other line unchanged.",
    files: { "code.py": "def old_name():\n    return 1\n\nprint(old_name())\n" },
    verify: async (dir) => {
      const t = await read(dir, "code.py");
      return t.includes("def new_name") && t.includes("print(new_name())") && !t.includes("old_name") && t.includes("return 1");
    },
  },
  {
    id: "remove-line",
    prompt: "Delete the line containing DEBUG from app.log, keeping all other lines in their original order.",
    files: { "app.log": "INFO start\nDEBUG noisy\nINFO end\n" },
    verify: async (dir) => {
      const t = await read(dir, "app.log");
      return !t.includes("DEBUG") && t.includes("INFO start") && t.includes("INFO end") && t.indexOf("INFO start") < t.indexOf("INFO end");
    },
  },
];

// Eval runs must not write to the user's real session log; the printed table is
// the record. Mirrors the subagent sink in src/agents.ts.
const SINK: Session = { id: "eval", path: "", events: [], append: async () => {} } as unknown as Session;

const ui: RunUi = {
  status() {}, textDelta() {}, reasoningDelta() {}, endStream() {},
  toolBadge() {}, resultLine() {}, warn() {}, error() {}, blank() {},
  askPermission: async () => "deny", // full-auto should never reach here; deny is the safe fallback
};

export async function runTask(t: Task, cfg: any): Promise<{ pass: boolean; turns: number; secs: number; err?: string; text?: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), `anvil-eval-${t.id}-`));
  const prev = process.cwd();
  const t0 = Date.now();
  try {
    for (const [name, content] of Object.entries(t.files ?? {})) {
      const p = path.join(dir, name);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, content);
    }
    process.chdir(dir); // runTurn captures process.cwd() per call, so this scopes every tool
    const result = await runTurn({
      cfg: { ...cfg, mode: "full-auto" },
      system: "You are anvil, a terminal coding agent. Use tools to complete the task, then reply concisely.",
      history: [],
      session: SINK,
      engine: new PermissionEngine("full-auto", [], []),
      ui,
      input: t.prompt,
      signal: new AbortController().signal,
    });
    return { pass: await t.verify(dir, result.text ?? ""), turns: result.turns, secs: (Date.now() - t0) / 1000, text: result.text };
  } catch (e) {
    return { pass: false, turns: 0, secs: (Date.now() - t0) / 1000, err: String(e) };
  } finally {
    process.chdir(prev);
    await rm(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = Bun.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (args.includes("--list")) {
    for (const t of TASKS) console.log(t.id);
    return;
  }
  const only = get("--task");
  const tasks = only ? TASKS.filter(t => t.id === only) : TASKS;
  if (!tasks.length) {
    console.error(`no task matches --task ${only}. Known: ${TASKS.map(t => t.id).join(", ")}`);
    process.exit(2);
  }

  const { config: cfg, warnings } = await loadConfig({
    mode: "full-auto",
    model: get("--model"),
    base_url: get("--base-url"), // e.g. http://127.0.0.1:11434/v1 for a local Ollama
  });
  for (const w of warnings) console.error(`warning: ${w}`);
  if (!cfg.provider.model) {
    console.error("no model configured — set ANVIL_MODEL, or pass --model");
    process.exit(2);
  }

  console.log(`anvil eval — ${cfg.provider.kind} ${cfg.provider.model} · mode=full-auto · ${tasks.length} task(s)\n`);
  let pass = 0;
  const records: EvalRecord[] = [];
  const date = new Date().toISOString();
  for (const t of tasks) {
    const r = await runTask(t, cfg);
    if (r.pass) pass++;
    records.push({ date, model: cfg.provider.model, task: t.id, pass: r.pass, turns: r.turns, secs: Number(r.secs.toFixed(1)) });
    console.log(`  ${t.id.padEnd(14)} ${r.pass ? "PASS" : "FAIL"}  ${r.turns} turns  ${r.secs.toFixed(1)}s${r.err ? `  ${r.err}` : ""}`);
  }
  const pct = Math.round((pass / tasks.length) * 100);
  console.log(`\n— ${pass}/${tasks.length} (${pct}%)`);
  // Before the exit: process.exit would drop the write.
  await appendEvalRecords(records);
  process.exit(pass === tasks.length ? 0 : 1);
}

if (import.meta.main) main();