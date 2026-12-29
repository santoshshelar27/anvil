import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHooks, HOOK_EVENTS } from "../src/hooks";
import type { HookConfig } from "../src/types";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "anvil-hooks-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const hook = (command: string, extra: Partial<HookConfig> = {}): HookConfig =>
  ({ event: "preToolUse", command, ...extra });

describe("hooks", () => {
  test("exit 0 allows, exit 2 denies with the hook's reason", async () => {
    const ok = await runHooks([hook("exit 0")], "preToolUse", {});
    expect(ok.deny).toBeUndefined();
    const no = await runHooks([hook("echo denied-by-policy >&2; exit 2")], "preToolUse", {});
    expect(no.deny).toBe("denied-by-policy");
  });

  test("exit 0 with JSON stdout can replace tool args", async () => {
    const out = await runHooks([hook(`printf '{"args":{"path":"safe.txt"}}'`)], "preToolUse", {});
    expect(out.args).toEqual({ path: "safe.txt" });
  });

  test("preToolUse failures fail closed", async () => {
    const out = await runHooks([hook("exit 1")], "preToolUse", {});
    expect(out.deny).toContain("failed");
  });

  test("other events fail open with a warning", async () => {
    const warns: string[] = [];
    const out = await runHooks(
      [{ event: "postToolUse", command: "exit 1" }],
      "postToolUse",
      {},
      { warn: (m: string) => warns.push(m) },
    );
    expect(out.deny).toBeUndefined();
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("postToolUse");
  });

  test("matcher limits a hook to its tool", async () => {
    const hooks = [hook("exit 2", { matcher: "bash" })];
    const other = await runHooks(hooks, "preToolUse", { tool_name: "read" }, { matcher: "read" });
    expect(other.deny).toBeUndefined();
    const mine = await runHooks(hooks, "preToolUse", { tool_name: "bash" }, { matcher: "bash" });
    expect(mine.deny).toBeDefined();
  });

  test("payload arrives as JSON on stdin", async () => {
    await runHooks(
      [{ event: "sessionStart", command: "cat > captured.json" }],
      "sessionStart",
      { cwd: dir, model: "m1" },
      { cwd: dir },
    );
    const j = JSON.parse(await Bun.file(path.join(dir, "captured.json")).text());
    expect(j.hook_event_name).toBe("sessionStart");
    expect(j.model).toBe("m1");
  });

  test("per-hook timeout kills a hanging hook (fail-closed for preToolUse)", async () => {
    const out = await runHooks([hook("sleep 5", { timeout: 300 })], "preToolUse", {});
    expect(out.deny).toContain("timed out");
  });

  test("HOOK_EVENTS lists the wired events", () => {
    expect([...HOOK_EVENTS].sort()).toEqual(["onCompact", "postToolUse", "preToolUse", "sessionEnd", "sessionStart"]);
  });

  test("timeout kills a backgrounded grandchild holding the stdout pipe", async () => {
    const t0 = Date.now();
    const out = await runHooks([hook("sleep 3 & exit 0", { timeout: 200 })], "preToolUse", {});
    expect(out.deny).toContain("timed out");
    expect(Date.now() - t0).toBeLessThan(2500); // the group kill ends the wait, not the grandchild's exit
  });

  test("abort kills a running hook (fail-closed for preToolUse)", async () => {
    const ac = new AbortController();
    const p = runHooks([hook("sleep 5", { timeout: 10_000 })], "preToolUse", {}, { signal: ac.signal });
    ac.abort();
    const out = await p;
    expect(out.deny).toContain("aborted");
  });

  test("a hook's replaced args feed the next hook; a later deny wins", async () => {
    const out = await runHooks(
      [hook(`printf '{"args":{"a":1}}'`), hook("cat > seen.json; echo no >&2; exit 2")],
      "preToolUse",
      { tool_name: "bash", args: { command: "orig" }, cwd: dir },
      { cwd: dir },
    );
    expect(out.deny).toBe("no");
    const seen = JSON.parse(await Bun.file(path.join(dir, "seen.json")).text());
    expect(seen.args).toEqual({ a: 1 });
  });
});