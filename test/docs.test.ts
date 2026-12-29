import { describe, test, expect } from "bun:test";
import { readdir, readFile } from "node:fs/promises";

describe("docs", () => {
  test("README's documented test count matches the suite", async () => {
    // Counts plain `test(` declarations, which matches `bun test`'s total exactly today. A
    // generated test (test.each, a loop) would make this a lower bound, so fix the counter
    // here rather than let the README number drift again.
    const files = (await readdir("test")).filter(f => f.endsWith(".test.ts"));
    let declared = 0;
    for (const f of files) {
      const src = await readFile(`test/${f}`, "utf8");
      declared += src.split("\n").filter(line => /^\s*test\(/.test(line)).length;
    }
    const documented = Number((await readFile("README.md", "utf8")).match(/bun test\s+#\s+(\d+) unit tests/)?.[1]);
    expect(Number.isNaN(documented), "README must state the count as `bun test  # N unit tests`").toBe(false);
    expect(documented).toBe(declared);
  });
});