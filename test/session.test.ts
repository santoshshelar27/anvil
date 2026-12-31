import { describe, test, expect, afterAll } from "bun:test";
import { rm } from "node:fs/promises";
import { Session, rebuildMessages, loadSessionEvents, newSessionId, forkSession, renderMarkdown } from "../src/session";
import { PermissionEngine } from "../src/permissions";
import { runTurn, type RunUi } from "../src/loop";
import type { Config } from "../src/types";

const made: string[] = [];

afterAll(async () => {
  for (const id of made) await rm(`${(await import("node:path")).default.join((await import("node:os")).homedir(), ".anvil", "sessions", id + ".jsonl")}`, { force: true });
});

describe("session", () => {
  test("newSessionId format", () => {
    expect(newSessionId()).toMatch(/^s-\d{8}-\d{6}-[a-z0-9]{2,4}$/);
  });

  test("append + load round-trip", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();
    await s.append("user", { text: "hello" });
    await s.append("assistant", { text: "hi", tool_calls: [] });
    await s.append("tool_result", { tool_call_id: "t1", name: "read", content: "file" });

    const events = await loadSessionEvents(s.id);
    expect(events.map(e => e.type)).toEqual(["user", "assistant", "tool_result"]);
    expect(events[0].text).toBe("hello");
    expect(events[0].ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("rebuildMessages reconstructs chat history", () => {
    const events = [
      { ts: "", type: "user", text: "do thing" },
      { ts: "", type: "assistant", text: "", tool_calls: [{ id: "c1", name: "read", arguments: '{"path":"a"}' }] },
      { ts: "", type: "tool_result", tool_call_id: "c1", name: "read", content: "AAA" },
      { ts: "", type: "assistant", text: "done", tool_calls: [] },
    ];
    const msgs = rebuildMessages(events as any);
    expect(msgs).toEqual([
      { role: "user", content: "do thing" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "read", arguments: '{"path":"a"}' }] },
      { role: "tool", tool_call_id: "c1", name: "read", content: "AAA" },
      { role: "assistant", content: "done" },
    ]);
  });

  test("rebuildMessages replays a compaction as the summary plus tail", () => {
    // Without this branch the pre-compact transcript survives the resume and the session
    // re-compacts on turn one. The tail is repeated inside history on purpose: that is what
    // compactHistory returns (src/compaction.ts:94-97).
    const events = [
      { ts: "", type: "user", text: "old 1" },
      { ts: "", type: "assistant", text: "old 2", tool_calls: [] },
      {
        ts: "",
        type: "compaction",
        messages: 2,
        history: [
          { role: "user", content: "<conversation-summary>prior work</conversation-summary>" },
          { role: "user", content: "old 2" },
        ],
      },
      { ts: "", type: "user", text: "after" },
    ];
    expect(rebuildMessages(events as any).map(m => m.content)).toEqual([
      "<conversation-summary>prior work</conversation-summary>",
      "old 2",
      "after",
    ]);
  });

  test("a compaction event without history keeps the old drop behavior", () => {
    // Logs written before src/loop.ts:252 carried no history; they must not suddenly vanish.
    const events = [
      { ts: "", type: "user", text: "old" },
      { ts: "", type: "compaction", messages: 0 },
      { ts: "", type: "user", text: "after" },
    ];
    expect(rebuildMessages(events as any).map(m => m.content)).toEqual(["old", "after"]);
  });

  test("forkSession copies events and appends independently", async () => {
    const src = new Session();
    made.push(src.id);
    await src.init();
    await src.append("user", { text: "first" });
    await src.append("assistant", { text: "second" });

    const forked = await forkSession(src.id);
    expect(forked).not.toBeNull();
    expect(forked!.id).not.toBe(src.id);
    made.push(forked!.id);

    // The copy carries the source's events...
    expect((await loadSessionEvents(forked!.id)).map(e => e.text)).toEqual(["first", "second"]);
    // ...and appending to the fork leaves the original untouched, which is the whole point.
    await forked!.append("user", { text: "third" });
    expect((await loadSessionEvents(src.id)).map(e => e.text)).toEqual(["first", "second"]);
    expect((await loadSessionEvents(forked!.id)).map(e => e.text)).toEqual(["first", "second", "third"]);
  });

  test("forkSession on a missing id returns null", async () => {
    expect(await forkSession("s-does-not-exist-xyz")).toBeNull();
  });

  test("loadSessionEvents on missing id returns []", async () => {
    expect(await loadSessionEvents("s-does-not-exist-xyz")).toEqual([]);
  });
});

describe("secret redaction", () => {
  // 20 chars after the prefix, so it clears the {16,} floor without being a real key.
  const KEY = "sk-proj-A1b2C3d4E5f6G7h8I9j0";

  test("a secret in tool output never reaches the JSONL", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();
    await s.append("tool_result", { tool_call_id: "t1", name: "read", content: `OPENAI_API_KEY=${KEY}` });
    // Nested one level deeper, inside a tool_call argument string: redact() has to walk it.
    await s.append("assistant", { text: "", tool_calls: [{ id: "c1", name: "bash", arguments: `{"command":"curl -H 'Bearer ${KEY}'"}` }] });

    const raw = await Bun.file(s.path).text();
    expect(raw).not.toContain(KEY);
    expect(raw).toContain("[redacted]");
    // The in-memory copy is redacted too: it is a credential-bearing object in the process.
    expect(JSON.stringify(s.events)).not.toContain(KEY);
  });

  test("in-memory events are bounded while the file keeps everything", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();
    for (let i = 0; i < 520; i++) await s.append("user", { text: `m${i}` });
    expect(s.events.length).toBe(500); // EVENT_CAP in session.ts
    expect(s.events[0].text).toBe("m20"); // oldest dropped
    expect(s.events[499].text).toBe("m519"); // newest kept
    expect((await loadSessionEvents(s.id)).length).toBe(520); // the file is the record
  });

  test("ordinary prose is not collateral damage", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();
    const text = "review the risk- assessment and this task- note, then a short sk-abc";
    await s.append("user", { text });
    expect((await loadSessionEvents(s.id))[0].text).toBe(text);
  });

  test("an exported session is readable Markdown carrying no credential", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();
    await s.append("user", { text: "read the env" });
    await s.append("assistant", { text: "", tool_calls: [{ id: "c1", name: "read", arguments: '{"path":".env"}' }] });
    await s.append("tool_result", { tool_call_id: "c1", name: "read", content: `API_KEY=${KEY}\nPORT=3000` });
    await s.append("permission", { tool: "read", subject: ".env", verdict: "allow", reason: "" });

    const md = renderMarkdown(s.id, s.events);
    expect(md).not.toContain(KEY);
    expect(md).toContain("# session ");
    expect(md).toContain("## you");
    expect(md).toContain("read the env");
    expect(md).toContain("### read");
    expect(md).toContain("API_KEY=[redacted]");
    expect(md).toContain("PORT=3000"); // the rest of the file survives alongside the secret
    expect(md).toContain("*permission*");
  });
});

// --- resume and fork, end to end through runTurn ---
// The unit tests above check rebuildMessages in isolation; nothing checked that a resumed
// session actually puts the prior turn in front of the model. Drives the real loop against a
// stubbed gateway that records every request body, reusing the fetch-stub pattern from
// test/safety.test.ts:213.
const cfg: Config = {
  provider: { kind: "openai", model: "m", small_model: "s", base_url: "https://example.invalid/v1" },
  mode: "full-auto", allow: [], deny: [], max_turns: 5, hooks: [], mcpServers: {},
};
const ui: RunUi = {
  status() {}, textDelta() {}, reasoningDelta() {}, endStream() {},
  toolBadge() {}, resultLine() {}, warn() {}, error() {}, blank() {},
  askPermission: async () => "deny", // never reached: the stub replies with text, no tool calls
};

// One turn on `session`, returning the messages the gateway was actually sent.
async function turn(session: Session, history: any[], input: string): Promise<any[]> {
  const real = globalThis.fetch;
  const seen: any[][] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    seen.push(JSON.parse(init.body).messages);
    return new Response(
      [
        'data: {"choices":[{"delta":{"content":"ok"}}]}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1}}',
        "data: [DONE]",
      ].join("\n\n"),
      { headers: { "content-type": "text/event-stream" } },
    );
  }) as any;
  try {
    await runTurn({
      cfg, system: "test", history, session,
      engine: new PermissionEngine("full-auto", [], []), ui, input,
      signal: new AbortController().signal,
    });
  } finally { globalThis.fetch = real; }
  return seen.at(-1)!;
}

describe("resume and fork end to end", () => {
  test("a resumed session puts the previous turn in front of the model", async () => {
    const s = new Session();
    made.push(s.id);
    await s.init();

    await turn(s, [], "first");
    // Resume the way src/index.ts does: log -> events -> chat history.
    const resumed = rebuildMessages(await loadSessionEvents(s.id));
    const sent = await turn(s, resumed, "second");
    expect(sent.map(m => m.content)).toContain("first");
    expect(sent.map(m => m.content)).toContain("second");
  });

  test("a fork continues on its own log and leaves the source alone", async () => {
    const src = new Session();
    made.push(src.id);
    await src.init();
    await turn(src, [], "first");

    const forked = await forkSession(src.id);
    expect(forked).not.toBeNull();
    made.push(forked!.id);

    const resumed = rebuildMessages(await loadSessionEvents(forked!.id));
    const sent = await turn(forked!, resumed, "second");
    expect(sent.map(m => m.content)).toContain("first"); // the fork inherits the history...
    expect((await loadSessionEvents(src.id)).map(e => e.text)).not.toContain("second"); // ...without writing to the source
    expect((await loadSessionEvents(forked!.id)).map(e => e.text)).toContain("second");
  });
});