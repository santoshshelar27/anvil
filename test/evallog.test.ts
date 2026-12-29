import { describe, test, expect, afterEach } from "bun:test";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { appendEvalRecords, type EvalRecord } from "../scripts/eval";
import { renderTrend } from "../scripts/eval-report";

let dir = "";
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = ""; });

const rec = (task: string, pass: boolean, over: Partial<EvalRecord> = {}): EvalRecord => ({
  date: "2026-12-29T00:00:00.000Z", model: "m1", task, pass, turns: 2, secs: 1.5, ...over,
});

describe("appendEvalRecords", () => {
  test("writes one parseable line per record with every field", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "anvil-evallog-"));
    const to = path.join(dir, "nested", "results.jsonl");
    await appendEvalRecords([rec("write-file", true), rec("read-file", false)], to);
    const lines = (await readFile(to, "utf8")).trim().split("\n").map(l => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ date: "2026-12-29T00:00:00.000Z", model: "m1", task: "write-file", pass: true, turns: 2, secs: 1.5 });
    expect(lines[1].pass).toBe(false);
  });

  test("appends rather than truncating, so history survives", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "anvil-evallog-"));
    const to = path.join(dir, "results.jsonl");
    await appendEvalRecords([rec("a", true)], to);
    await appendEvalRecords([rec("a", false)], to);
    expect((await readFile(to, "utf8")).trim().split("\n")).toHaveLength(2);
  });

  test("an empty run writes nothing at all", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "anvil-evallog-"));
    const to = path.join(dir, "results.jsonl");
    await appendEvalRecords([], to);
    expect(await Bun.file(to).exists()).toBe(false);
  });
});

describe("renderTrend", () => {
  test("shows at least two runs side by side", () => {
    const out = renderTrend([rec("write-file", false, { model: "m1" }), rec("write-file", true, { model: "m2" })]);
    expect(out).toContain("write-file");
    expect(out).toContain("FAIL");
    expect(out).toContain("PASS"); // both runs visible in one row
    expect(out).toContain("models: m1, m2");
  });

  test("keeps the most recent runs and drops older ones", () => {
    const many = Array.from({ length: 9 }, (_, i) => rec("t", i >= 4)); // first four fail, last five pass
    const out = renderTrend(many, 5);
    expect(out).toContain("5/5"); // only the newest five counted
    expect(out).not.toContain("FAIL");
  });

  test("sorts tasks so the table is stable across runs", () => {
    const out = renderTrend([rec("zebra", true), rec("alpha", false)]);
    expect(out.indexOf("alpha")).toBeLessThan(out.indexOf("zebra"));
  });
});