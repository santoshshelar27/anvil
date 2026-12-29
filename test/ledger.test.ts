import { test, expect } from "bun:test";
import { estimateTokens, messageTokens, historyTokens } from "../src/ledger";
import type { ChatMessage } from "../src/types";

test("estimateTokens is chars/4 rounded up", () => {
  expect(estimateTokens("")).toBe(0);
  expect(estimateTokens("abcd")).toBe(1);
  expect(estimateTokens("abcde")).toBe(2);
});

test("messageTokens counts content and tool_calls JSON", () => {
  const plain: ChatMessage = { role: "user", content: "abcd" };
  expect(messageTokens(plain)).toBe(1);
  const withCalls: ChatMessage = {
    role: "assistant",
    content: "",
    tool_calls: [{ id: "c1", name: "read", arguments: '{"path":"a.ts"}' }],
  };
  expect(messageTokens(withCalls)).toBeGreaterThan(estimateTokens('{"path":"a.ts"}'));
});

test("historyTokens sums messages", () => {
  const h: ChatMessage[] = [
    { role: "user", content: "abcd" },
    { role: "tool", tool_call_id: "x", name: "read", content: "efgh" },
  ];
  expect(historyTokens(h)).toBe(2);
});