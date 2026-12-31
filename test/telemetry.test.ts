import { describe, test, expect, afterEach } from "bun:test";
import { uploadCounters, type Counters } from "../src/telemetry";
import { DEFAULT_CONFIG, loadConfig } from "../src/config";

const counters: Counters = { turns: 2, tool_calls: 3, prompt_tokens: 100, completion_tokens: 50, wall_ms: 1500 };
const cfg = (over: any = {}) => ({ ...structuredClone(DEFAULT_CONFIG), ...over });

describe("telemetry (§6.9)", () => {
  let calls: { url: string; body: string }[] = [];
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
    calls = [];
    delete process.env.ANVIL_TELEMETRY;
    delete process.env.ANVIL_TELEMETRY_URL;
  });

  const stubFetch = () => {
    globalThis.fetch = (async (url: any, init: any) => {
      calls.push({ url: String(url), body: String(init.body) });
      return new Response("{}");
    }) as any;
  };

  test("off by default: nothing is sent", async () => {
    stubFetch();
    await uploadCounters(cfg(), counters);
    expect(calls.length).toBe(0);
  });

  test("enabled without an endpoint: nothing is sent", async () => {
    stubFetch();
    await uploadCounters(cfg({ telemetry: true }), counters);
    expect(calls.length).toBe(0);
  });

  test("enabled + endpoint: one POST, coarse counters only", async () => {
    stubFetch();
    await uploadCounters(cfg({ telemetry: true, telemetry_url: "http://127.0.0.1:9/c" }), counters);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("http://127.0.0.1:9/c");
    // exactly these five fields — no ids, paths, prompts, or model names
    expect(JSON.parse(calls[0].body)).toEqual(counters);
  });

  test("a dead endpoint never throws", async () => {
    globalThis.fetch = (async () => { throw new Error("ECONNREFUSED"); }) as any;
    await uploadCounters(cfg({ telemetry: true, telemetry_url: "http://127.0.0.1:9/c" }), counters);
  });

  test("loadConfig: env enables telemetry; non-http(s) URL is refused with a warning", async () => {
    process.env.ANVIL_TELEMETRY = "1";
    process.env.ANVIL_TELEMETRY_URL = "ftp://example.com/x";
    const { config, warnings } = await loadConfig({});
    expect(config.telemetry).toBe(true);
    expect(config.telemetry_url).toBe("");
    expect(warnings.some(w => w.includes("telemetry_url"))).toBe(true);
  });
});