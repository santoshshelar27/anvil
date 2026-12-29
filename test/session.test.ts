import { describe, test, expect, afterAll } from "bun:test";
import { rm } from "node:fs/promises";
import { Session, rebuildMessages, loadSessionEvents, newSessionId } from "../src/session";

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

  test("loadSessionEvents on missing id returns []", async () => {
    expect(await loadSessionEvents("s-does-not-exist-xyz")).toEqual([]);
  });
});