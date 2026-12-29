import { streamChat } from "./gateway";
import { estimateTokens } from "./ledger";
import type { ChatMessage, ProviderConfig } from "./types";

// How many recent messages to keep verbatim after compaction.
export const KEEP_RECENT = 8;

export function summarizeTranscript(history: ChatMessage[]): string {
  return history
    .map(m => {
      if (m.role === "user") return `USER: ${m.content}`;
      if (m.role === "assistant") {
        const calls = m.tool_calls?.map(tc => `${tc.name}(${tc.arguments.slice(0, 200)})`).join(", ");
        return `ASSISTANT: ${m.content}${calls ? `\nTOOL CALLS: ${calls}` : ""}`;
      }
      return `TOOL RESULT (${m.name}): ${m.content.slice(0, 500)}`;
    })
    .join("\n\n");
}

// Index where the kept tail starts; never orphan a tool result from its
// assistant tool_calls by walking past leading tool messages.
export function tailStart(history: ChatMessage[], keepRecent: number = KEEP_RECENT): number {
  let i = Math.max(0, history.length - keepRecent);
  while (i < history.length && history[i].role === "tool") i++;
  return i;
}

// Micro-compaction (plan §244, policies b+c): mutate stale tool results in
// place — truncate old outputs to head+tail, collapse duplicate reads to a
// pointer line. Returns estimated tokens freed. Policy (a) (consumed-by-later-
// edit) is deferred: it needs tool_call arg linkage the history doesn't carry.
const MICRO_HEAD = 400;
const MICRO_TAIL = 200;
const MICRO_MIN = 200; // estimated tokens; below this, evicting isn't worth it

export function microCompactHistory(history: ChatMessage[]): number {
  const cut = tailStart(history); // the recent tail is never touched
  const seenReads = new Set<string>();
  let freed = 0;
  for (let i = 0; i < cut; i++) {
    const m = history[i];
    if (m.role !== "tool") continue;
    const before = estimateTokens(m.content);
    if (before < MICRO_MIN) continue;
    if (m.name === "read") {
      if (seenReads.has(m.content)) {
        m.content = "[read result omitted — duplicate of an earlier read]";
        freed += before - estimateTokens(m.content);
        continue;
      }
      seenReads.add(m.content);
    }
    const head = m.content.slice(0, MICRO_HEAD);
    const tail = m.content.slice(-MICRO_TAIL);
    // Last match: the real trailing exit code — an earlier ^exit: line is a
    // grep/echo false positive inside the output, not something to re-insert.
    const exitLine = [...m.content.matchAll(/^exit: .*$/gm)].at(-1)?.[0];
    const kept = exitLine && !head.includes(exitLine) && !tail.includes(exitLine) ? `${exitLine}\n` : "";
    const marker = `\n[truncated …${before - estimateTokens(head) - estimateTokens(tail)} tokens]\n`;
    m.content = head + marker + kept + tail;
    freed += before - estimateTokens(m.content);
  }
  return freed;
}

export async function compactHistory(opts: {
  provider: ProviderConfig;
  history: ChatMessage[];
  signal: AbortSignal;
}): Promise<ChatMessage[] | null> {
  const { provider, history, signal } = opts;
  const cut = tailStart(history);
  if (cut <= 0) return null; // nothing old enough to drop
  const prompt = [
    {
      role: "user" as const,
      content:
        "Summarize this conversation so work can continue without losing context. " +
        "Keep: the user's goals, decisions made, files changed and what changed, errors and fixes, current state and next steps. " +
        "Be concise but specific (include file paths and identifiers).\n\n" +
        summarizeTranscript(history.slice(0, cut)),
    },
  ];
  let text = "";
  try {
    for await (const ev of streamChat(provider, "", prompt, [], signal)) {
      if (ev.type === "text") text += ev.text;
    }
  } catch {
    return null;
  }
  if (!text.trim()) return null;
  return [
    { role: "user", content: `<conversation-summary>\nEarlier context was compacted. Summary of prior work:\n${text.trim()}\n</conversation-summary>` },
    ...history.slice(cut),
  ];
}