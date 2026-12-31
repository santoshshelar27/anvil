import path from "node:path";
import { lstatSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import type { ToolCtx, ToolSpec } from "./types";
import { isSandboxDenial, sandboxArgv } from "./sandbox";
import { countOccurrences, escapesWorkspace, globToRegex, protectedPathReason, rel, resolveShell, shellArgs, subprocessEnv, toSlash, walkFiles } from "./util";

export const TOOL_OUTPUT_CAP = 24_000;

// Errors surfaced to the model as tool results ("Error: ..."), not crashes.
export class ToolError extends Error {}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function looksBinary(bytes: Uint8Array): boolean {
  return bytes.slice(0, Math.min(8192, bytes.length)).includes(0);
}

// --- hard-deny guardrail for bash: best-effort last line of defense, NOT OS-level protection ---
// Exported so test/safety.test.ts can assert every class here has corpus coverage; a new
// rule with no case would otherwise ship invisible.
export const HARD_DENY: Array<{ re: RegExp; why: string }> = [
  // Recursive force delete of / or ~. Handles combined flags (-rf), separate flags (-r -f),
  // long options (--recursive --force), optional `--`, quoting, backslash-escaped r\m, and
  // /, /*, /., ~, $HOME, ${HOME}. Scoped deletes like `rm -rf /tmp/build` stay allowed.
  { re: /\br\\?m\s+(?:(?:-{1,2}[\w-]+|--)\s+)*["']?(?:\/[a-zA-Z]\*|\/|~|\$\{?HOME\}?)["']?(?:[/*.]|$|\s|[;"'])|\br\\?m\s+(?=[^|;&]*\s(?:--recursive|-[a-zA-Z]*r[a-zA-Z]*)\b)(?=[^|;&]*\s(?:--force|-[a-zA-Z]*f[a-zA-Z]*)\b)(?:[^|;&]*\s)?["']?(?:\/[a-zA-Z]\*|\/|~|\$\{?HOME\}?)["']?(?:\/\*|\/\.|\/(?!\w)|\s|$|[;"'])/i, why: "recursive force delete of / or ~" },
  // Any depth, not just the bare directory: /etc and /etc/passwd are the same loss.
  // /var/folders and /var/tmp are exempt — that is scratch space an agent legitimately
  // cleans. shortcut: /private/etc and other aliased paths stay unlisted, P3 sandbox covers those.
  { re: /\br\\?m\s+(?:(?:-{1,2}[\w-]+|--)\s+)*-{1,2}[\w-]*r[\w-]*\s+(?:--\s+)?["']?\/(?:etc|bin|sbin|usr|boot|sys|dev|var)(?:\/|\s|$|[;"'])((?!folders\/|tmp\/))/i, why: "rm -r on a system directory" },
  { re: /\bmkfs(?:\.\w+)?\b/, why: "mkfs formats a disk" },
  { re: /\bdd\b[^|;&]*\bof=["']?\/{1,2}dev\/(?:sd|hd|nvme|disk|rd|loop)/, why: "dd writing to a raw device" },
  // Match any function name in a fork bomb pattern: `name(){ name | name & }; name`.
  { re: /([:\w-]+)\s*\(\)\s*\{\s*\1\s*\|\s*\1\s*&\s*\}\s*;\s*\1/, why: "fork bomb" },
  { re: /\b(shutdown|reboot|halt|poweroff|init\s+[06])\b/, why: "power state change" },
  // Allow optional sudo flags (e.g. -u root, -n, --) before the destructive command.
  // Alternatives are disjoint on the first flag token + arg so matching is linear-time (no ReDoS).
  { re: /\bsudo\s+(?:(?:-[ugCprtU]\s+[^-\s]\S*|--|-[a-zA-Z]{2,}|-[^ugCprtU\s-])\s+)*(rm|mkfs|dd|shutdown|reboot|halt|chmod|chown)\b/, why: "sudo with a destructive command" },
  // Same option and terminator vocabulary as the rm rules above: --recursive, 0777, optional `--`,
  // and trailing `;`, `/*`, or system directories. Scoped `chmod 777 /tmp/build` stays allowed.
  { re: /\bchmod\s+(?:(?:-{1,2}[\w-]+|--)\s+)*0?777\s+(?:--\s+)?\/(?:(?:etc|bin|sbin|usr|boot|sys|dev)\b|\*|\.|\/|(?!\w)|\s|$|[;"'])/, why: "chmod 777 on /" },
  { re: /\bshred\b[^|;&]*\/dev\/(?:sd|hd|nvme|disk|rd|loop)/, why: "shred on a raw device" },
  { re: /\bfind\s+\/(?:\s|$)[^|;&]*\s-delete\b/, why: "find / -delete" },
  { re: /\bbase64\s+(?:-d|--decode)\b[^;&]*\|\s*(?:ba|z|da)?sh\b/, why: "piping base64-decoded payload to a shell" },
  // Any branch, not just main: a force push rewrites remote history either way. Matches
  // `git push --force`, `-f`, combined short flags (`-uf`), `git -C . push --force`, and
  // refspec force pushes (`git push origin +main`).
  { re: /\bgit\s+(?:-[cC]\s+\S+\s+)*push\b(?=[^|;&]*\s(?:--force|--force-with-lease|-[a-zA-Z]*f[a-zA-Z]*|\+[^\s|;&]+)(?:\s|$|[;"']))/, why: "force push rewrites remote history" },
  // One rule per registry, so a new vendor is a word here and not a new list.
  { re: /\b(?:npm\s+publish|bun\s+publish|yarn\s+publish|pnpm\s+publish|pip\s+upload|twine\s+upload|cargo\s+publish|gem\s+push|docker\s+push|gh\s+release\s+create)\b/, why: "publishing to a registry or release" },
];

// --- individual tools ---

async function runRead(args: any, ctx: ToolCtx): Promise<string> {
  const p = path.resolve(ctx.cwd, String(args.path ?? ""));
  // Reads gate nothing in permissions.ts (kind === "read" returns allow before the mode
  // check), so this is the only boundary between a model and a credential file.
  const reason = protectedPathReason(p);
  if (reason) throw new ToolError(`blocked: ${reason}`);
  const file = Bun.file(p);
  if (!(await file.exists())) throw new ToolError(`no such file: ${rel(ctx.cwd, p)}`);
  if (file.size > MAX_FILE_BYTES) throw new ToolError(`file larger than ${MAX_FILE_BYTES / 1024 / 1024}MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (looksBinary(bytes)) throw new ToolError("binary file; not shown");
  let text = new TextDecoder().decode(bytes);
  if (text.endsWith("\n")) text = text.slice(0, -1);
  const lines = text.split("\n");
  const offset = Math.max(1, Number(args.offset) || 1);
  const limit = Math.min(Math.max(Number(args.limit) || 2000, 1), 5000);
  const start = offset - 1;
  const slice = lines.slice(start, start + limit);
  ctx.readFiles.add(p);
  let out = slice.map((l, i) => `${start + i + 1}\t${l}`).join("\n");
  const remaining = lines.length - (start + slice.length);
  if (remaining > 0) out += `\n[... ${remaining} more lines ...]`;
  return out || "(empty file)";
}

// Refuse writing through hard links (nlink > 1), which realpath() cannot detect
// as escaping the workspace.
function assertNotHardLinked(p: string): void {
  try {
    const st = lstatSync(p);
    if (!st.isDirectory() && st.nlink > 1) {
      throw new ToolError(`blocked: refusing to modify hard-linked file (${st.nlink} links)`);
    }
  } catch (err) {
    if (err instanceof ToolError) throw err;
    /* file does not exist yet */
  }
}

async function runWrite(args: any, ctx: ToolCtx): Promise<string> {
  const p = path.resolve(ctx.cwd, String(args.path ?? ""));
  // Protected paths are checked first so the corpus can assert which rule fired; both guards
  // block either way, so the order is about the message, not the decision.
  const reason = protectedPathReason(p);
  if (reason) throw new ToolError(`blocked: ${reason}`);
  if (escapesWorkspace(ctx.cwd, p)) throw new ToolError(`blocked: path escapes working dir: ${args.path}`);
  assertNotHardLinked(p);
  const content = String(args.content ?? "");
  const exists = await Bun.file(p).exists();
  if (exists && !ctx.readFiles.has(p)) throw new ToolError(`file exists and was not read yet; read ${rel(ctx.cwd, p)} first`);
  await Bun.write(p, content); // Bun.write creates parent directories
  ctx.readFiles.add(p);
  return `wrote ${content.length} chars to ${rel(ctx.cwd, p)}`;
}

async function runEdit(args: any, ctx: ToolCtx): Promise<string> {
  const p = path.resolve(ctx.cwd, String(args.path ?? ""));
  const reason = protectedPathReason(p);
  if (reason) throw new ToolError(`blocked: ${reason}`);
  if (escapesWorkspace(ctx.cwd, p)) throw new ToolError(`blocked: path escapes working dir: ${args.path}`);
  assertNotHardLinked(p);
  if (!ctx.readFiles.has(p)) throw new ToolError(`file not read yet; read ${rel(ctx.cwd, p)} first`);
  let oldStr = String(args.old_string ?? "");
  let newStr = String(args.new_string ?? "");
  if (!oldStr) throw new ToolError("old_string is required");
  if (oldStr === newStr) throw new ToolError("old_string and new_string are identical");
  const replaceAll = Boolean(args.replace_all);
  const text = await Bun.file(p).text();
  let count = countOccurrences(text, oldStr);
  if (count === 0 && text.includes("\r\n")) {
    // CRLF-tolerant retry: model quoted LF but the file uses CRLF (Windows).
    const crlfOld = oldStr.split("\n").join("\r\n");
    count = countOccurrences(text, crlfOld);
    if (count > 0) {
      oldStr = crlfOld;
      newStr = newStr.split("\n").join("\r\n");
    }
  }
  if (count === 0) throw new ToolError("old_string not found in file");
  if (!replaceAll && count > 1) throw new ToolError(`old_string matches ${count} places; make it unique or pass replace_all`);
  // split/join instead of String.replace so $& / $1 in new_string stay literal.
  const parts = text.split(oldStr);
  const next = replaceAll ? parts.join(newStr) : parts[0] + newStr + parts.slice(1).join(oldStr);
  await Bun.write(p, next);
  return `edited ${rel(ctx.cwd, p)} (${count} replacement${count > 1 ? "s" : ""})`;
}

// --- apply_patch: atomic multi-file patches in the canonical *** Add/Update/Delete File format ---
type PatchSection = { op: "add" | "update" | "delete"; p: string; lines: string[] };

function parsePatch(patch: string): PatchSection[] {
  const raw = patch.split("\n");
  if (raw.length && raw[raw.length - 1] === "") raw.pop(); // trailing newline is not a content line
  const sections: PatchSection[] = [];
  let cur: PatchSection | null = null;
  for (const l of raw) {
    const line = l.replace(/\r$/, ""); // tolerate CRLF patch documents: strip before directive matching
    const m = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/);
    if (m) {
      cur = { op: m[1].toLowerCase() as PatchSection["op"], p: m[2].trim(), lines: [] };
      sections.push(cur);
    } else if (/^\*\*\* /.test(line)) {
      const t = line.trim();
      if (t !== "*** Begin Patch" && t !== "*** End Patch") throw new ToolError(`patch rejected: unknown directive: ${t}`);
    } else if (!cur) {
      throw new ToolError("patch rejected: content before any *** Add/Update/Delete File directive");
    } else {
      cur.lines.push(line);
    }
  }
  if (!sections.length) throw new ToolError("patch rejected: no *** Add/Update/Delete File sections");
  return sections;
}

// Hunks match content (not line numbers), sequentially from a cursor; all-or-nothing per file.
function applyHunks(text: string, patchLines: string[], file: string): string {
  const crlf = text.includes("\r\n");
  const sep = crlf ? "\r\n" : "\n";
  const hadTrail = text.endsWith("\n");
  const arr = text.split(/\r?\n/);
  if (arr.length && arr[arr.length - 1] === "") arr.pop();
  let hunk: { op: string; text: string }[] = [];
  let cursor = 0;
  const flush = () => {
    if (!hunk.length) return;
    const matchOps = hunk.filter(o => o.op !== "+");
    if (!matchOps.length) {
      // A pure-`+` hunk is only unambiguous at position 0 of an empty file.
      if (arr.length) throw new ToolError(`patch rejected: ${file}: hunk has no context or removed lines`);
      arr.push(...hunk.filter(o => o.op !== "-").map(o => o.text));
      hunk = [];
      return;
    }
    let at = -1;
    for (let i = cursor; at < 0 && i + matchOps.length <= arr.length; i++) {
      let j = i;
      let ok = true;
      for (const o of matchOps) { if (arr[j] !== o.text) { ok = false; break; } j++; }
      if (ok) at = i;
    }
    if (at < 0) throw new ToolError(`patch rejected: ${file}: hunk did not match (looked for "${matchOps[0].text.slice(0, 40)}" from line ${cursor + 1})`);
    const repl = hunk.filter(o => o.op !== "-").map(o => o.text);
    arr.splice(at, matchOps.length, ...repl);
    cursor = at + repl.length;
    hunk = [];
  };
  for (const l of patchLines) {
    if (l.startsWith("@@")) { flush(); continue; }
    const op = l[0];
    if (op === "+" || op === "-" || op === " ") hunk.push({ op, text: l.slice(1) });
    else if (l === "") hunk.push({ op: " ", text: "" }); // bare blank line = empty context line
    else throw new ToolError(`patch rejected: ${file}: malformed hunk line: ${l.slice(0, 40)}`);
  }
  flush();
  if (!arr.length) return "";
  return arr.join(sep) + (hadTrail ? sep : "");
}

async function runApplyPatch(args: any, ctx: ToolCtx): Promise<string> {
  const patch = String(args.patch ?? "");
  if (!patch.trim()) throw new ToolError("patch is empty");
  // Validate and compute everything first, so hunk/path errors write nothing.
  // shortcut: not a transaction — an IO error mid-phase-2 can leave earlier files written; the error surfaces to the model for retry.
  const sections = parsePatch(patch);
  const writes: { p: string; text: string }[] = [];
  const deletes: string[] = [];
  const notes: string[] = [];
  for (const s of sections) {
    const p = path.resolve(ctx.cwd, s.p);
    const r = rel(ctx.cwd, p);
    if (escapesWorkspace(ctx.cwd, p)) throw new ToolError(`patch rejected: path escapes working dir: ${s.p}`);
    const reason = protectedPathReason(p); // same guard as write/edit: .env, .git/, ssh keys, ...
    if (reason) throw new ToolError(`blocked: ${reason}`);
    if (s.op === "update") assertNotHardLinked(p);
    if (writes.some(w => w.p === p) || deletes.includes(p)) throw new ToolError(`patch rejected: duplicate section for ${r}`);
    const f = Bun.file(p);
    if (s.op === "add") {
      if (await f.exists()) throw new ToolError(`patch rejected: ${r} already exists; use Update File`);
      if (s.lines.some(l => !l.startsWith("+"))) throw new ToolError(`patch rejected: ${r}: Add File content lines must start with "+"`);
      writes.push({ p, text: s.lines.length ? s.lines.map(l => l.slice(1)).join("\n") + "\n" : "" });
      notes.push(`added ${r}`);
    } else if (s.op === "update") {
      if (!ctx.readFiles.has(p)) throw new ToolError(`patch rejected: ${r} not read yet; read it first`);
      if (!(await f.exists())) throw new ToolError(`patch rejected: ${r}: no such file`);
      const text = await f.text();
      if (text.length > MAX_FILE_BYTES) throw new ToolError(`patch rejected: ${r}: larger than ${MAX_FILE_BYTES / 1024 / 1024}MB`);
      writes.push({ p, text: applyHunks(text, s.lines, r) });
      notes.push(`updated ${r}`);
    } else {
      if (!ctx.readFiles.has(p)) throw new ToolError(`patch rejected: ${r} not read yet; read it first`);
      if (!(await f.exists())) throw new ToolError(`patch rejected: ${r}: no such file`);
      deletes.push(p);
      notes.push(`deleted ${r}`);
    }
  }
  for (const w of writes) await Bun.write(w.p, w.text);
  for (const d of deletes) await rm(d);
  for (const w of writes) ctx.readFiles.add(w.p);
  return `patch applied: ${notes.join("; ")}`;
}

async function runBash(args: any, ctx: ToolCtx): Promise<string> {
  const command = String(args.command ?? "");
  if (!command.trim()) throw new ToolError("command is required");
  for (const d of HARD_DENY) {
    if (d.re.test(command)) throw new ToolError(`blocked: ${d.why}`);
  }
  const shell = resolveShell();
  const sandboxed = ctx.sandbox === "workspace";
  // Wrapped before both spawn sites, so background tasks are sandboxed too. They get no
  // escalation: a detached task is already running by the time a denial would surface.
  const argv = sandboxArgv(ctx.cwd, shellArgs(shell, command));
  const bg = args.run_in_background === true || args.run_in_background === "true"; // some models send booleans as strings, which validateArgs allows
  if (bg) {
    const proc = Bun.spawn(argv, {
      cwd: ctx.cwd,
      env: subprocessEnv({ ANVIL: "1" }),
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      detached: true, // own process group: Ctrl-C signals the foreground pgid, which must not include the task
    });
    const task: BgTask = { id: bgNextId++, command, proc, status: "running", buf: "" };
    bgTasks.push(task);
    pruneBgTasks();
    // Detached on purpose: no timeout and no abort wiring, so the task survives Ctrl-C.
    void (async () => {
      const feed = async (s: any) => {
        const d = new TextDecoder();
        try {
          for await (const c of s) task.buf = capBuf(task.buf + d.decode(c, { stream: true }));
          task.buf = capBuf(task.buf + d.decode()); // flush a multibyte char split across chunks
        } catch {}
      };
      const [, , code] = await Promise.all([feed(proc.stdout), feed(proc.stderr), proc.exited]);
      task.status = `done (exit ${code})`;
      pruneBgTasks();
    })();
    return `background task #${task.id} started (pid ${proc.pid}); use bash_output with id ${task.id} to read output`;
  }
  const timeoutMs = Math.min(Math.max(Number(args.timeout) || 120_000, 1000), 600_000);
  const proc = Bun.spawn(argv, {
    cwd: ctx.cwd,
    env: subprocessEnv({ ANVIL: "1" }),
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  let killed: string | null = null;
  const timer = setTimeout(() => {
    killed = `timeout after ${Math.round(timeoutMs / 1000)}s`;
    proc.kill();
  }, timeoutMs);
  const onAbort = () => {
    killed = "interrupted by user";
    proc.kill();
  };
  if (ctx.signal.aborted) onAbort();
  else ctx.signal.addEventListener("abort", onAbort, { once: true });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    let out = "";
    if (stdout) out += `stdout:\n${stdout}\n`;
    if (stderr) out += `stderr:\n${stderr}\n`;
    out += `exit: ${killed ? `killed (${killed})` : exitCode}`;
    // The sandbox decides at syscall time, so a block cannot be predicted beforehand:
    // run it, see EPERM, then offer the unsandboxed retry.
    if (sandboxed && !killed && isSandboxDenial(out) && ctx.escalate) {
      if (await ctx.escalate(`the OS sandbox blocked this: ${command}`)) return runBash(args, { ...ctx, sandbox: "off" });
    }
    return out;
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener("abort", onAbort);
  }
}

// --- background tasks: detached bash runs; in-memory registry, recent output only, not persisted ---
type BgTask = { id: number; command: string; proc: any; status: string; buf: string };
const BG_BUF_CAP = 64_000; // keep the most recent output; bash_output tail= reads the end
const BG_TASK_CAP = 50; // bound the registry; finished tasks are pruned oldest-first (T09)
let bgTasks: BgTask[] = [];
let bgNextId = 1;
const capBuf = (s: string) => (s.length > BG_BUF_CAP ? s.slice(-BG_BUF_CAP) : s);

// Finished tasks are pruned oldest-first; running ones never are. Pruning runs on both push
// and completion, so a batch that all finishes after the last push still gets bounded.
function pruneBgTasks() {
  if (bgTasks.length <= BG_TASK_CAP) return;
  let over = bgTasks.length - BG_TASK_CAP;
  bgTasks = bgTasks.filter((t) => t.status === "running" || over-- <= 0);
}

async function runBgOutput(args: any): Promise<string> {
  if (args.id === undefined || args.id === null) {
    if (!bgTasks.length) return "no background tasks";
    return bgTasks.map(t => `#${t.id} ${t.status} — ${t.command}`).join("\n");
  }
  const t = bgTasks.find(t => t.id === Number(args.id));
  if (!t) throw new ToolError(`no background task #${args.id}; call bash_output without id to list tasks`);
  let body = t.buf.trimEnd();
  const tail = Number(args.tail);
  if (tail > 0) body = body.split("\n").slice(-tail).join("\n");
  if (!body) body = "(no output yet)";
  return `#${t.id} ${t.status} — ${t.command}\n${body}`;
}

// walkFiles caps depth but not elapsed time, so a grep over a big tree ignored ESC and a
// pathological glob could hold the turn open. Checked per file, once, for both walkers.
// shortcut: fixed 30s ceiling, make it configurable if a legitimate repo needs longer.
export const WALK_TIMEOUT_MS = 30_000;

export async function* boundedWalk(cwd: string, signal: AbortSignal, timeoutMs = WALK_TIMEOUT_MS): AsyncGenerator<string> {
  const deadline = Date.now() + timeoutMs;
  for await (const f of walkFiles(cwd)) {
    if (signal.aborted) throw new ToolError("interrupted by user");
    if (Date.now() >= deadline) throw new ToolError(`timed out after ${timeoutMs / 1000}s searching the tree`);
    yield f;
  }
}

async function runGlob(args: any, ctx: ToolCtx): Promise<string> {
  const pattern = String(args.pattern ?? "");
  if (!pattern) throw new ToolError("pattern is required");
  const re = globToRegex(pattern);
  const out: string[] = [];
  for await (const f of boundedWalk(ctx.cwd, ctx.signal)) {
    if (protectedPathReason(f)) continue;
    if (re.test(toSlash(rel(ctx.cwd, f)))) {
      out.push(rel(ctx.cwd, f));
      if (out.length >= 1000) break;
    }
  }
  out.sort();
  if (!out.length) return "no matches";
  return out.join("\n") + (out.length >= 1000 ? "\n[... capped at 1000 matches ...]" : "");
}

async function runGrep(args: any, ctx: ToolCtx): Promise<string> {
  const pattern = String(args.pattern ?? "");
  if (!pattern) throw new ToolError("pattern is required");
  let re: RegExp;
  try {
    re = new RegExp(pattern);
  } catch (err: any) {
    throw new ToolError(`invalid regex: ${err.message}`);
  }
  const include = args.include ? String(args.include) : null;
  const includeRe = include ? globToRegex(include) : null;
  const out: string[] = [];
  outer: for await (const f of boundedWalk(ctx.cwd, ctx.signal)) {
    if (protectedPathReason(f)) continue;
    const rp = rel(ctx.cwd, f);
    if (includeRe && !includeRe.test(toSlash(rp))) continue;
    const file = Bun.file(f);
    if (file.size > 1024 * 1024) continue;
    let text: string;
    try {
      text = await file.text();
    } catch {
      continue; // skip unreadable files without aborting the whole grep
    }
    if (looksBinary(new TextEncoder().encode(text.slice(0, 8192)))) continue;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        out.push(`${rp}:${i + 1}: ${lines[i].slice(0, 200)}`);
        if (out.length >= 300) break outer;
      }
    }
  }
  return out.length ? out.join("\n") : "no matches";
}

async function runLs(args: any, ctx: ToolCtx): Promise<string> {
  const dir = path.resolve(ctx.cwd, String(args.path || "."));
  const reason = protectedPathReason(dir);
  if (reason) throw new ToolError(`blocked: ${reason}`);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    throw new ToolError(`cannot list: ${rel(ctx.cwd, dir)}`);
  }
  entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  const rows: string[] = [];
  for (const e of entries.slice(0, 500)) {
    if (e.isDirectory()) {
      rows.push(`${e.name}/`);
    } else {
      let size = "";
      try {
        size = String((await Bun.file(path.join(dir, e.name)).stat()).size);
      } catch {
        /* vanished */
      }
      rows.push(`${e.name}  ${size}`);
    }
  }
  if (!rows.length) return "(empty)";
  return rows.join("\n") + (entries.length > 500 ? `\n[... capped at 500 entries ...]` : "");
}

// --- todo: in-memory checklist, full-list replacement (not persisted across sessions) ---

type TodoItem = { content: string; status: "pending" | "in_progress" | "done" };
const TODO_STATUSES = ["pending", "in_progress", "done"];
const TODO_MARK: Record<TodoItem["status"], string> = { done: "[x]", in_progress: "[>]", pending: "[ ]" };
let todos: TodoItem[] = [];

export function clearTodos(): void {
  todos = [];
}

async function runTodo(args: any, ctx: ToolCtx): Promise<string> {
  if (!Array.isArray(args.todos)) throw new ToolError("todos must be an array");
  const next: TodoItem[] = [];
  for (const item of args.todos) {
    const content = typeof item?.content === "string" ? item.content.trim() : "";
    if (!content) throw new ToolError('every todo needs a non-empty "content" string');
    if (!TODO_STATUSES.includes(item?.status)) {
      throw new ToolError(`todo status must be one of ${TODO_STATUSES.join(", ")} (got ${JSON.stringify(item?.status)})`);
    }
    next.push({ content, status: item.status });
  }
  todos = next;
  if (!next.length) return "todo list cleared";
  const done = next.filter(t => t.status === "done").length;
  const active = next.filter(t => t.status === "in_progress").length;
  const head = `todo: ${done}/${next.length} done`
    + (active ? ` · ${active} in progress` : "")
    + (next.length - done - active ? ` · ${next.length - done - active} pending` : "");
  return head + "\n" + next.map(t => `${TODO_MARK[t.status]} ${t.content}`).join("\n");
}

// --- tool specs ---

export const TOOLS: ToolSpec[] = [
  {
    name: "read",
    kind: "read",
    description: "Read a text file with 1-based line numbers. Supports offset/limit for long files.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path, relative to the working directory or absolute" },
        offset: { type: "number", description: "1-based line number to start from" },
        limit: { type: "number", description: "Maximum number of lines to read" },
      },
      required: ["path"],
    },
    execute: runRead,
  },
  {
    name: "write",
    kind: "write",
    description: "Create or overwrite a file. Existing files must be read first. Parent directories are created automatically.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string", description: "Full file content" },
      },
      required: ["path", "content"],
    },
    execute: runWrite,
  },
  {
    name: "edit",
    kind: "write",
    description: "Replace an exact string in a file. The file must be read first and old_string must be unique unless replace_all is true.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
        replace_all: { type: "boolean" },
      },
      required: ["path", "old_string", "new_string"],
    },
    execute: runEdit,
  },
  {
    name: "apply_patch",
    kind: "write",
    description: "Apply a structured multi-file patch in one atomic call — every hunk must match or nothing is written. Format: '*** Add File: path' (content lines '+'-prefixed; file must not exist), '*** Update File: path' (hunks; '@@' separators optional; lines prefixed ' ' context, '-' remove, '+' add; matched in order from the top of the file), '*** Delete File: path'. '*** Begin Patch'/'*** End Patch' wrappers optional. Update/Delete require the file to have been read first; paths must stay inside the working dir. Prefer this over many write/edit calls for multi-file changes.",
    parameters: {
      type: "object",
      properties: {
        patch: { type: "string", description: "The patch document" },
      },
      required: ["patch"],
    },
    execute: runApplyPatch,
  },
  {
    name: "bash",
    kind: "exec",
    description: "Run a shell command and return stdout, stderr and exit code. Times out after `timeout` ms (default 120000). For long-running commands set run_in_background and read output later with bash_output.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: { type: "number", description: "Milliseconds; capped at 600000" },
        run_in_background: { type: "boolean", description: "Detach: returns a task id immediately; no timeout, survives interrupts; recent output kept in memory" },
      },
      required: ["command"],
    },
    execute: runBash,
  },
  {
    name: "bash_output",
    kind: "read", // pure inspection of in-memory task state; always allowed, batching-safe
    description: "List background bash tasks (omit id) or read one task's buffered output (stdout+stderr merged, last 64KB kept). tail=N returns only the last N lines — use it for large outputs.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "number", description: "Task id returned by bash with run_in_background; omit to list all tasks" },
        tail: { type: "number", description: "Return only the last N lines of the task output" },
      },
      required: [],
    },
    execute: runBgOutput,
  },
  {
    name: "glob",
    kind: "read",
    description: "Find files matching a glob pattern (e.g. \"src/**/*.ts\"). Returns paths relative to the working directory.",
    parameters: {
      type: "object",
      properties: { pattern: { type: "string" } },
      required: ["pattern"],
    },
    execute: runGlob,
  },
  {
    name: "grep",
    kind: "read",
    description: "Search file contents with a JavaScript regex. Returns path:line: text matches.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "JavaScript regular expression" },
        include: { type: "string", description: "Optional glob filter, e.g. \"*.ts\"" },
      },
      required: ["pattern"],
    },
    execute: runGrep,
  },
  {
    name: "ls",
    kind: "read",
    description: "List directory contents (directories first, with file sizes).",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Directory to list; defaults to the working directory" } },
      required: [],
    },
    execute: runLs,
  },
  {
    name: "todo",
    kind: "read", // in-memory state only; always allowed, never touches the filesystem
    description:
      "Maintain a task checklist for multi-step work (3+ steps). Each call sends the FULL list and replaces the previous one; an empty array clears it. Keep at most one item in_progress.",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          description: "The complete list",
          items: {
            type: "object",
            properties: {
              content: { type: "string", description: "Short imperative task description" },
              status: { type: "string", enum: ["pending", "in_progress", "done"] },
            },
            required: ["content", "status"],
          },
        },
      },
      required: ["todos"],
    },
    execute: runTodo,
  },
];

export const TOOL_SCHEMAS = TOOLS.map(t => ({ name: t.name, description: t.description, parameters: t.parameters }));

export const toolByName = new Map(TOOLS.map(t => [t.name, t]));

// Registers runtime tools (MCP servers) into the live registry; loop.ts reads
// TOOLS/toolByName per turn, so additions are picked up immediately.
export function addTools(specs: ToolSpec[], warn?: (m: string) => void): void {
  for (const t of specs) {
    if (toolByName.has(t.name)) { warn?.(`tool name collision: ${t.name} already registered — skipping`); continue; }
    TOOLS.push(t); toolByName.set(t.name, t);
  }
}

// Validates model-supplied arguments against a tool's JSON schema: required
// keys present, declared property types roughly respected (numbers and
// booleans arrive as strings from some models). Extra keys are allowed.
// Returns an error message, or null when valid.
export function validateArgs(params: Record<string, any>, args: any): string | null {
  if (args == null || typeof args !== "object" || Array.isArray(args)) return "arguments must be a JSON object";
  const props: Record<string, any> = params.properties ?? {};
  for (const key of params.required ?? []) {
    if (args[key] === undefined) return `missing required argument "${key}"`;
  }
  const ok: Record<string, (v: any) => boolean> = {
    string: v => typeof v === "string",
    number: v => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))),
    integer: v => typeof v === "number" || (typeof v === "string" && Number.isInteger(Number(v))),
    boolean: v => typeof v === "boolean" || v === "true" || v === "false",
    array: v => Array.isArray(v),
    object: v => Boolean(v) && typeof v === "object",
  };
  for (const [key, value] of Object.entries(args)) {
    const type = props[key]?.type;
    const check = type && ok[type];
    if (check && value !== undefined && value !== null && !check(value)) {
      return `argument "${key}" should be ${type}`;
    }
  }
  return null;
}