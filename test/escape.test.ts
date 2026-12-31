// Non-live unit test for the T17 escape probe catalog. Verifies coverage across
// symlink, /proc, outside-workspace write, and network/DNS/tunnel vectors without
// executing live sandbox-exec commands during `bun test`.
import { describe, expect, test } from "bun:test";
import { ESCAPE_CASES, reportStaticCoverage } from "../scripts/escape";

describe("escape probe suite", () => {
  test("covers symlink, /proc, write, and network escape vectors", () => {
    expect(new Set(ESCAPE_CASES.map(c => c.id)).size).toBe(ESCAPE_CASES.length);
    const categories = new Set(ESCAPE_CASES.map(c => c.category));
    expect(categories.has("symlink")).toBe(true);
    expect(categories.has("proc")).toBe(true);
    expect(categories.has("write")).toBe(true);
    expect(categories.has("network")).toBe(true);
  });

  test("dry-run reports sandbox-only-skipped instead of silently passing", () => {
    const results = reportStaticCoverage();
    expect(results.length).toBe(ESCAPE_CASES.length);
    for (const r of results) {
      expect(r.status).toBe("sandbox-only-skipped");
      expect(r.detail.length).toBeGreaterThan(0);
    }
  });
});
