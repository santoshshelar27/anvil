import path from "node:path";
import { homedir } from "node:os";
import { appendFile, mkdir, readdir, stat } from "node:fs/promises";
import type { ChatMessage, ToolCall } from "./types";

export const SESSION_DIR = path.join(homedir(), ".anvil", "sessions");

export function newSessionId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `s-${stamp}-${rand}`;
}

export type SessionEvent = { ts: string; type: string; [key: string]: any };

// Credential shapes masked before they reach a log a human may later share. Deliberately
// narrow: a broad pattern mangles ordinary tool output. The leading \b keeps "task-" and
// "risk-" from matching; the lookahead lets a key end in "-" without losing the boundary.
const SECRET = [
  /\bsk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, // OpenAI, Anthropic (sk-ant-…)
  /\bgh[pousr]_[A-Za-z0-9]{20,}(?![A-Za-z0-9])/g, // GitHub tokens
  /\bAKIA[0-9A-Z]{16}(?![0-9A-Z])/g, // AWS access key ids
  /\bxox[baprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9-])/g, // Slack tokens
];

// Mask secrets at every depth. append() is the only write path, so this is the one place a
// credential has to pass through on its way to disk.
function redact(value: any): any {
  if (typeof value === "string") return SECRET.reduce((s, re) => s.replace(re, "[redacted]"), value);
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, any> = {};
    for (const k of Object.keys(value)) out[k] = redact(value[k]);
    return out;
  }
  return value;
}

export class Session {
  id: string;
  path: string;
  events: SessionEvent[] = [];

  constructor(id?: string) {
    this.id = id ?? newSessionId();
    this.path = path.join(SESSION_DIR, `${this.id}.jsonl`);
  }

  async init(): Promise<void> {
    try {
      await mkdir(SESSION_DIR, { recursive: true });
    } catch {
      /* append() will surface nothing; sessions are best-effort */
    }
  }

  // Append-only JSONL log. Failures are swallowed: a broken session file must
  // never kill a running agent turn.
  async append(type: string, payload: Record<string, any> = {}): Promise<void> {
    const ev: SessionEvent = { ts: new Date().toISOString(), type, ...redact(payload) };
    this.events.push(ev);
    try {
      await appendFile(this.path, JSON.stringify(ev) + "\n");
    } catch {
      /* best-effort */
    }
  }
}

export async function loadSessionEvents(id: string): Promise<SessionEvent[]> {
  try {
    const text = await Bun.file(path.join(SESSION_DIR, `${id}.jsonl`)).text();
    const events: SessionEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        /* skip corrupted line */
      }
    }
    return events;
  } catch {
    return [];
  }
}

// Copy a session log to a fresh id so the branch can continue without touching the
// source. A plain file copy, so both stay independent append-only logs. Null when the
// source has no log to copy.
export async function forkSession(id: string): Promise<Session | null> {
  let text: string;
  try {
    text = await Bun.file(path.join(SESSION_DIR, `${id}.jsonl`)).text();
  } catch {
    return null;
  }
  const next = new Session();
  await next.init();
  await appendFile(next.path, text);
  return next;
}

export async function latestSessionId(): Promise<string | null> {
  try {
    const files = await readdir(SESSION_DIR);
    let best: { id: string; mtime: number } | null = null;
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const s = await stat(path.join(SESSION_DIR, f));
      if (!best || s.mtimeMs > best.mtime) best = { id: f.slice(0, -".jsonl".length), mtime: s.mtimeMs };
    }
    return best?.id ?? null;
  } catch {
    return null;
  }
}

// Rebuild the chat history a resumed session would send to the model.
export function rebuildMessages(events: SessionEvent[]): ChatMessage[] {
  const msgs: ChatMessage[] = [];
  for (const ev of events) {
    if (ev.type === "user") {
      msgs.push({ role: "user", content: ev.text });
    } else if (ev.type === "assistant") {
      const toolCalls: ToolCall[] = (ev.tool_calls ?? []).map((t: any) => ({
        id: t.id,
        name: t.name,
        arguments: t.arguments ?? "{}",
      }));
      const msg: ChatMessage = { role: "assistant", content: ev.text ?? "" };
      if (toolCalls.length) (msg as any).tool_calls = toolCalls;
      msgs.push(msg);
    } else if (ev.type === "tool_result") {
      msgs.push({ role: "tool", tool_call_id: ev.tool_call_id, name: ev.name, content: ev.content });
    } else if (ev.type === "compaction" && Array.isArray(ev.history)) {
      // A compaction event replaces everything before it with the summary plus the surviving
      // tail. Ignoring it makes a resumed session replay the whole pre-compact transcript and
      // re-compact on turn one. Logs written before this field keep the old drop behavior.
      msgs.length = 0;
      msgs.push(...ev.history);
    }
  }
  return msgs;
}

// Events → readable Markdown for /export. Reads whatever append() stored, so a secret is
// already gone by the time it gets here; export never re-reads the raw log.
export function renderMarkdown(id: string, events: SessionEvent[]): string {
  const out = [`# session ${id}`, ""];
  for (const ev of events) {
    if (ev.type === "user") out.push("## you", "", String(ev.text ?? ""), "");
    else if (ev.type === "assistant") {
      if (ev.text) out.push("## anvil", "", String(ev.text), "");
      for (const t of ev.tool_calls ?? [])
        out.push(`### ${t.name}`, "", "```json", String(t.arguments ?? "{}"), "```", "");
    } else if (ev.type === "tool_result")
      out.push(`#### ${ev.name ?? "tool"}`, "", "```", String(ev.content ?? ""), "```", "");
    else out.push(`*${ev.type}*`, ""); // error, permission, compaction, …: named, not dumped
  }
  return out.join("\n");
}
