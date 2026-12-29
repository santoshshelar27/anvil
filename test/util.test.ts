import { describe, test, expect } from "bun:test";
import { globToRegex, matchAllowPattern, truncate, countOccurrences, toSlash, estimateCost } from "../src/util";

describe("globToRegex", () => {
  test("* does not cross slashes", () => {
    expect(globToRegex("src/*.ts").test("src/a.ts")).toBe(true);
    expect(globToRegex("src/*.ts").test("src/x/a.ts")).toBe(false);
  });
  test("**/ matches zero or more directories", () => {
    expect(globToRegex("**/*.test.ts").test("a.test.ts")).toBe(true);
    expect(globToRegex("**/*.test.ts").test("test/unit/a.test.ts")).toBe(true);
  });
  test("** alone matches anything", () => {
    expect(globToRegex("src/**").test("src/a/b/c.ts")).toBe(true);
  });
  test("? matches a single char", () => {
    expect(globToRegex("a?c").test("abc")).toBe(true);
    expect(globToRegex("a?c").test("abbc")).toBe(false);
  });
  test("regex metachars are escaped", () => {
    expect(globToRegex("a+b.ts").test("a+b.ts")).toBe(true);
    expect(globToRegex("a+b.ts").test("aab.ts")).toBe(false);
  });
});

describe("matchAllowPattern", () => {
  test("bare tool name matches any subject", () => {
    expect(matchAllowPattern("bash", "bash", "rm -rf /")).toBe(true);
    expect(matchAllowPattern("bash", "read", "x")).toBe(false);
  });
  test("group glob on subject", () => {
    expect(matchAllowPattern("bash(git *)", "bash", "git status")).toBe(true);
    expect(matchAllowPattern("bash(git *)", "bash", "rm file")).toBe(false);
  });
  test("wrong tool in pattern does not match", () => {
    expect(matchAllowPattern("bash(git *)", "read", "git status")).toBe(false);
  });
  test("* group matches everything", () => {
    expect(matchAllowPattern("bash(*)", "bash", "anything")).toBe(true);
  });
  test("backslash paths normalized (Windows)", () => {
    expect(matchAllowPattern("edit(src/*.ts)", "edit", "src\\app.ts")).toBe(true);
  });
  test("empty pattern never matches", () => {
    expect(matchAllowPattern("", "bash", "x")).toBe(false);
    expect(matchAllowPattern("   ", "bash", "x")).toBe(false);
  });
});

describe("truncate", () => {
  test("short text passes through", () => {
    expect(truncate("hello", 100)).toBe("hello");
  });
  test("long text keeps head and tail with marker", () => {
    const text = "A".repeat(500) + "B".repeat(500);
    const out = truncate(text, 100);
    expect(out).toContain("[... truncated");
    expect(out.startsWith("A")).toBe(true);
    expect(out.endsWith("B".repeat(30))).toBe(true);
  });
});

describe("countOccurrences", () => {
  test("counts non-overlapping occurrences", () => {
    expect(countOccurrences("ababab", "ab")).toBe(3);
    expect(countOccurrences("aaa", "aa")).toBe(1);
  });
  test("empty needle is zero", () => {
    expect(countOccurrences("abc", "")).toBe(0);
  });
  test("no match", () => {
    expect(countOccurrences("abc", "z")).toBe(0);
  });
});

describe("estimateCost", () => {
  test("null when pricing not configured", () => {
    expect(estimateCost({ prompt_tokens: 1000, completion_tokens: 500 }, {})).toBeNull();
  });
  test("USD per 1M tokens", () => {
    expect(estimateCost({ prompt_tokens: 1_000_000, completion_tokens: 200_000 }, { input_price: 3, output_price: 15 })).toBeCloseTo(6);
  });
});

describe("toSlash", () => {
  test("converts backslashes", () => {
    expect(toSlash("a\\b\\c")).toBe("a/b/c");
    expect(toSlash("a/b")).toBe("a/b");
  });
});