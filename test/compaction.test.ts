import { test, expect } from "bun:test";
import { tailStart, summarizeTranscript, compactHistory, microCompactHistory, KEEP_RECENT } from "../src/compaction";
import type { ChatMessage } from "../src/types";

function msg(i: number, role: ChatMessage["role"]): ChatMessage {
  if (role === "assistant") return { role, content: `a${i}`, tool_calls: [{ id: `c${i}`, name: "read", arguments: "{}" }] };
  if (role === "tool") return { role, tool_call_id: `c${i}`, name: "read", content: `r${i}` };
  return { role, content: `u${i}` };
}

test("tailStart returns 0 for short history", () => {
  const h = [msg(1, "user"), msg(2, "assistant"), msg(3, "tool")];
  expect(tailStart(h)).toBe(0);
});

test("tailStart keeps recent window and never starts on a tool message", () => {
  // 12 messages; window of 8 starts at index 4 which is a tool result.
  const h: ChatMessage[] = [
    msg(0, "user"), msg(1, "assistant"), msg(2, "tool"), msg(3, "assistant"),
    msg(4, "tool"), msg(5, "assistant"), msg(6, "tool"), msg(7, "user"),
    msg(8, "assistant"), msg(9, "tool"), msg(10, "assistant"), msg(11, "tool"),
  ];
  expect(tailStart(h)).toBe(5); // index 4 is tool → walks to 5
  expect(h[tailStart(h)].role).not.toBe("tool");
});

test("summarizeTranscript formats roles, tool calls, and caps tool output", () => {
  const h: ChatMessage[] = [
    { role: "user", content: "do x" },
    { role: "assistant", content: "ok", tool_calls: [{ id: "c1", name: "read", arguments: "{\"path\":\"a.ts\"}" }] },
    { role: "tool", tool_call_id: "c1", name: "read", content: "z".repeat(900) },
  ];
  const s = summarizeTranscript(h);
  expect(s).toContain("USER: do x");
  expect(s).toContain("ASSISTANT: ok\nTOOL CALLS: read({\"path\":\"a.ts\"})");
  expect(s).toContain("TOOL RESULT (read): ");
  expect(s).not.toContain("z".repeat(501));
});

test("compactHistory returns null when nothing is old enough (no network)", async () => {
  const h = Array.from({ length: KEEP_RECENT }, (_, i) => msg(i, "user" as const));
  expect(await compactHistory({ provider: { kind: "openai", model: "m" }, history: h, signal: new AbortController().signal })).toBeNull();
});

// The summarization path itself had no coverage: the test above only reaches the
// early null return. loop.ts:248 replaces history with this result, so both the
// summary shape and tail integrity are load-bearing.
function stubSummary(text: string): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      [
        `data: {"choices":[{"delta":{"content":${JSON.stringify(text)}}}]}`,
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":4}}',
        "data: [DONE]",
      ].join("\n\n"),
      { headers: { "content-type": "text/event-stream" } },
    )) as any;
  return () => { globalThis.fetch = real; };
}

function oldPrefixPlusTail(): ChatMessage[] {
  return [
    { role: "user", content: "old goal" },
    { role: "assistant", content: "old answer" },
    ...Array.from({ length: KEEP_RECENT }, (_, i) => msg(100 + i, "user")),
  ];
}

const noNet = { provider: { kind: "openai" as const, model: "m" }, signal: new AbortController().signal };

test("compactHistory keeps the tail verbatim and leads with the summary", async () => {
  const restore = stubSummary("the user wanted x");
  try {
    const h = oldPrefixPlusTail();
    const out = await compactHistory({ ...noNet, history: h });
    expect(out).not.toBeNull();
    expect(out![0].role).toBe("user");
    expect(out![0].content).toContain("<conversation-summary>");
    expect(out![0].content).toContain("the user wanted x");
    // The tail is the user's recent work; dropping even one message here is data loss.
    expect(out!.slice(1)).toEqual(h.slice(tailStart(h)));
  } finally {
    restore();
  }
});

test("compactHistory returns null when the gateway fails, leaving history to the caller", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("gateway down"); }) as any;
  try {
    expect(await compactHistory({ ...noNet, history: oldPrefixPlusTail() })).toBeNull();
  } finally {
    globalThis.fetch = real;
  }
});

test("microCompactHistory truncates old tool output to head+tail, keeping the exit line", () => {
  const big = "H".repeat(1000) + "\nmid\n" + "T".repeat(1000) + "\nexit: 0";
  const h: ChatMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", arguments: "{}" }] },
    { role: "tool", tool_call_id: "c1", name: "bash", content: big },
    ...Array.from({ length: KEEP_RECENT }, (_, i) => msg(i, "user")),
  ];
  const freed = microCompactHistory(h);
  expect(freed).toBeGreaterThan(0);
  expect(h[2].content).toContain("[truncated");
  expect(h[2].content.startsWith("H".repeat(400))).toBe(true); // head kept
  expect(h[2].content.endsWith("exit: 0")).toBe(true); // exit code survives (plan §244)
  expect(h[3].content).toBe("u0"); // recent tail untouched
});

test("microCompactHistory collapses duplicate old reads and leaves the tail alone", () => {
  const dup = "D".repeat(1000);
  const h: ChatMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "read", arguments: "{}" }] },
    { role: "tool", tool_call_id: "c1", name: "read", content: dup },
    { role: "assistant", content: "", tool_calls: [{ id: "c2", name: "read", arguments: "{}" }] },
    { role: "tool", tool_call_id: "c2", name: "read", content: dup },
    ...Array.from({ length: KEEP_RECENT }, (_, i) => msg(i, "user")),
  ];
  microCompactHistory(h);
  expect(h[2].content).toContain("[truncated"); // first read: truncated, not dropped
  expect(h[4].content).toContain("duplicate"); // second read: pointer line
});

test("microCompactHistory keeps the real trailing exit code, not a false-positive line", () => {
  const content = "A".repeat(500) + "\nexit: fake\n" + "B".repeat(1500) + "\nexit: 0";
  const h: ChatMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "bash", arguments: "{}" }] },
    { role: "tool", tool_call_id: "c1", name: "bash", content },
    ...Array.from({ length: KEEP_RECENT }, (_, i) => msg(i, "user")),
  ];
  microCompactHistory(h);
  expect(h[2].content).not.toContain("exit: fake"); // middle false positive dropped, not re-inserted
  expect(h[2].content.endsWith("exit: 0")).toBe(true); // the real trailing exit code survives
});

test("microCompactHistory leaves small results and recent tails untouched", () => {
  const smallOld: ChatMessage[] = [
    { role: "tool", tool_call_id: "c0", name: "bash", content: "x".repeat(100) }, // old but ~25 tokens
    ...Array.from({ length: KEEP_RECENT }, (_, i) => msg(i, "user")),
  ];
  expect(microCompactHistory(smallOld)).toBe(0);
  expect(smallOld[0].content).toBe("x".repeat(100));
  const short: ChatMessage[] = [
    { role: "user", content: "go" },
    { role: "tool", tool_call_id: "c1", name: "bash", content: "Z".repeat(5000) },
  ];
  expect(microCompactHistory(short)).toBe(0); // nothing outside the keep-recent window
  expect(short[1].content).toBe("Z".repeat(5000));
});