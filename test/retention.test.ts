// Non-vacuity checks for the compaction retention probe (scripts/retention.ts).
// The probe reports "N/M at-risk facts retained"; if the planted facts all landed in
// the kept tail, or never reached the summarization prompt, it would report a
// flattering 100% while measuring nothing. These assert the probe cannot drift there.
import { describe, expect, test } from "bun:test";
import { tailStart, summarizeTranscript } from "../src/compaction";
import { buildTranscript, makeFacts } from "../scripts/retention";

const facts = makeFacts();
const { history, placed } = buildTranscript(facts, 12);
const cut = tailStart(history);
const atRisk = facts.filter((_, i) => placed[i] < cut);

describe("retention probe is measuring something", () => {
  test("places every fact it was given", () => {
    expect(placed.length).toBe(facts.length);
    // Indices must be distinct and in range, or the at-risk filter is arbitrary.
    expect(new Set(placed).size).toBe(placed.length);
    expect(Math.min(...placed)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...placed)).toBeLessThan(history.length);
  });

  test("puts the majority of facts below the compaction cut", () => {
    expect(atRisk.length).toBeGreaterThan(facts.length / 2);
    // And some above it, so the tail-exclusion logic is actually exercised.
    expect(facts.length - atRisk.length).toBeGreaterThan(0);
  });

  test("every at-risk fact reaches the summarization prompt", () => {
    const prompt = summarizeTranscript(history.slice(0, cut)).toLowerCase();
    for (const f of atRisk) expect(prompt).toContain(f.token);
  });

  test("tokens are distinctive enough that a summary cannot fake one", () => {
    // Each token is unique; a probe matching on a shared word would pass by accident.
    expect(new Set(facts.map(f => f.token)).size).toBe(facts.length);
    // WORDS and the action list are parallel arrays; a short one plants "undefined".
    expect(facts.filter(f => f.line.includes("undefined")).length).toBe(0);
  });
});