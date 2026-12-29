import type { ChatMessage } from "./types";

// Plan §214 token ledger, source (3): chars/4 estimator. Provider usage
// (source 1) still drives the compaction trigger; this sizes what the provider
// hasn't seen yet — e.g. how much micro-compaction freed.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function messageTokens(m: ChatMessage): number {
  let n = estimateTokens(String(m.content ?? ""));
  if (m.role === "assistant" && m.tool_calls?.length) n += estimateTokens(JSON.stringify(m.tool_calls));
  return n;
}

export function historyTokens(history: ChatMessage[]): number {
  return history.reduce((sum, m) => sum + messageTokens(m), 0);
}