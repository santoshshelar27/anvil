import { describe, test, expect } from "bun:test";
import { runTurn } from "../src/loop";
import { DEFAULT_CONFIG } from "../src/config";
import { PermissionEngine } from "../src/permissions";
import type { Config } from "../src/types";

// runTurn touches nothing else on the session before the guards fire, so a no-op stub
// keeps this off the real ~/.anvil/sessions.
const session = { id: "t", path: "", events: [], append: async () => {} } as any;
const ui = { textDelta() {}, reasoningDelta() {}, endStream() {}, status() {}, warn() {}, error() {}, toolBadge() {} } as any;

// A negative threshold trips the comparison on turn 1: the guards are pure comparisons
// against elapsed time and accumulated cost, so no network round-trip is needed.
async function trip(over: Partial<Config>) {
  const cfg: Config = { ...structuredClone(DEFAULT_CONFIG), ...over };
  return runTurn({
    cfg, system: "", history: [], session, ui,
    engine: new PermissionEngine("plan", [], []), input: "go", signal: new AbortController().signal,
  });
}

describe("budget guards", () => {
  test("max_turns stops the loop and names itself", async () => {
    const r = await trip({ max_turns: 0 });
    expect(r.status).toBe("budget");
    expect(r.why).toBe("max_turns");
  });

  test("max_wall_time_min stops the loop and names itself", async () => {
    const r = await trip({ max_wall_time_min: -1 });
    expect(r.status).toBe("budget");
    expect(r.why).toBe("max_wall_time_min");
  });

  test("max_cost_usd stops the loop and names itself", async () => {
    const r = await trip({ max_cost_usd: -1, provider: { ...DEFAULT_CONFIG.provider, input_price: 3, output_price: 15 } });
    expect(r.status).toBe("budget");
    expect(r.why).toBe("max_cost_usd");
  });
});