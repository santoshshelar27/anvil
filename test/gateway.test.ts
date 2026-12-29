import { describe, test, expect, afterEach } from "bun:test";
import { sseLines, parseOpenAIStream, parseAnthropicStream, openaiMessages, anthropicPayload, GatewayError, applyContextWindow } from "../src/gateway";
import type { GatewayEvent } from "../src/types";

function streamFrom(text: string): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(text));
      c.close();
    },
  });
}

async function collect(gen: AsyncGenerator<GatewayEvent>): Promise<GatewayEvent[]> {
  const out: GatewayEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}

const parseOpenAI = (text: string) => collect(parseOpenAIStream(sseLines(streamFrom(text))));
const parseAnthropic = (text: string) => collect(parseAnthropicStream(sseLines(streamFrom(text))));

describe("sseLines", () => {
  test("splits on newlines, strips CR, skips blanks, flushes tail", async () => {
    const lines: string[] = [];
    for await (const l of sseLines(streamFrom("a\r\n\r\nb\nc"))) lines.push(l);
    expect(lines).toEqual(["a", "b", "c"]);
  });
});

describe("parseOpenAIStream", () => {
  test("text, reasoning, tool_call assembly, usage, finish", async () => {
    const fixture = [
      `data: {"choices":[{"delta":{"reasoning_content":"think"}}]}`,
      `data: {"choices":[{"delta":{"content":"Hel"}}]}`,
      `data: {"choices":[{"delta":{"content":"lo"}}]}`,
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"bash","arguments":"{\\"comm"}}]}}]}`,
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"and\\":\\"ls\\"}"}}]}}]}`,
      `data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}`,
      `data: [DONE]`,
    ].join("\n\n");
    const evs = await parseOpenAI(fixture);
    expect(evs).toEqual([
      { type: "reasoning", text: "think" },
      { type: "text", text: "Hel" },
      { type: "text", text: "lo" },
      { type: "tool_call", index: 0, id: "call_1", name: "bash", args: '{"comm' },
      { type: "tool_call", index: 0, id: undefined, name: undefined, args: 'and":"ls"}' },
      { type: "usage", prompt_tokens: 10, completion_tokens: 5 },
      { type: "finish", reason: "tool_calls" },
    ]);
  });

  test("skips malformed JSON frames", async () => {
    const evs = await parseOpenAI(`data: {bad json}\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}`);
    expect(evs).toEqual([{ type: "text", text: "ok" }]);
  });

  test("error frame throws GatewayError", async () => {
    let err: any = null;
    try {
      await parseOpenAI(`data: {"error":{"message":"rate limited","code":429}}`);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GatewayError);
    expect(err.message).toBe("rate limited");
  });
});

describe("parseAnthropicStream", () => {
  test("tool_use block + input_json_delta + stop", async () => {
    const fixture = [
      `event: message_start`,
      `data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}`,
      ``,
      `event: content_block_start`,
      `data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"read"}}`,
      ``,
      `event: content_block_delta`,
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"pat"}}`,
      ``,
      `event: content_block_delta`,
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"h\\":\\"a\\"}"}}`,
      ``,
      `event: message_delta`,
      `data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}`,
      ``,
      `event: message_stop`,
      `data: {"type":"message_stop"}`,
    ].join("\n");
    const evs = await parseAnthropic(fixture);
    expect(evs).toEqual([
      { type: "usage", prompt_tokens: 12, completion_tokens: 0 },
      { type: "tool_call", index: 0, id: "tu_1", name: "read", args: "" },
      { type: "tool_call", index: 0, partial_json: '{"pat' },
      { type: "tool_call", index: 0, partial_json: 'h":"a"}' },
      { type: "usage", prompt_tokens: 0, completion_tokens: 7 },
      { type: "finish", reason: "tool_use" },
    ]);
  });

  test("text_delta and thinking_delta", async () => {
    const fixture = [
      `event: content_block_delta`,
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm"}}`,
      ``,
      `event: content_block_delta`,
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}}`,
    ].join("\n");
    const evs = await parseAnthropic(fixture);
    expect(evs).toEqual([
      { type: "reasoning", text: "hmm" },
      { type: "text", text: "hi" },
    ]);
  });

  test("error event throws", async () => {
    let err: any = null;
    try {
      await parseAnthropic(`event: error\ndata: {"type":"error","error":{"message":"overloaded"}}`);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GatewayError);
  });
});

describe("request builders", () => {
  test("openaiMessages maps system/assistant/tool roles", () => {
    const msgs = openaiMessages("sys", [
      { role: "user", content: "q" },
      { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "read", arguments: "{}" }] },
      { role: "tool", tool_call_id: "c1", name: "read", content: "result" },
    ]);
    expect(msgs[0]).toEqual({ role: "system", content: "sys" });
    expect(msgs[2]).toEqual({ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }] });
    expect(msgs[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "result" });
  });

  test("anthropicPayload groups tool results into one user message", () => {
    const payload = anthropicPayload(
      { kind: "anthropic", model: "m" },
      "sys",
      [
        { role: "user", content: "q" },
        { role: "assistant", content: "", tool_calls: [{ id: "c1", name: "read", arguments: '{"path":"a"}' }] },
        { role: "tool", tool_call_id: "c1", name: "read", content: "AAA" },
      ],
      []
    );
    expect(payload.system).toBe("sys");
    expect(payload.stream).toBe(true);
    expect(payload.messages[1].content).toEqual([{ type: "tool_use", id: "c1", name: "read", input: { path: "a" } }]);
    expect(payload.messages[2].content[0]).toEqual({ type: "tool_result", tool_use_id: "c1", content: "AAA" });
  });
});

describe("applyContextWindow", () => {
  const real = globalThis.fetch;
  afterEach(() => { globalThis.fetch = real; });

  test("fills context_window from /v1/models when config leaves it unset", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ data: [{ id: "m", max_model_len: 32768 }] }), { status: 200 });
    }) as any;
    const provider: any = { kind: "openai", model: "m", base_url: "http://localhost:9" };
    await applyContextWindow(provider);
    expect(provider.context_window).toBe(32768);
    expect(calls).toBe(1);
  });

  test("an explicit config wins and the server is never contacted", async () => {
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response("{}", { status: 200 }); }) as any;
    const provider: any = { kind: "openai", model: "m", base_url: "http://localhost:9", context_window: 8192 };
    await applyContextWindow(provider);
    expect(provider.context_window).toBe(8192);
    expect(calls).toBe(0); // the guard, not a swallowed fetch error, is what preserves this
  });
});