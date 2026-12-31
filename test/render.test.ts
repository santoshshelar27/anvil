import { describe, expect, test } from "bun:test";
import { FRAME_MS, Renderer } from "../src/render";

describe("Renderer frame stats", () => {
  test("counts one frame per public Ui call", () => {
    const r = new Renderer(true);
    expect(r.frameStats()).toEqual({ frames: 0, slow: 0, maxMs: 0 });
    r.blank(); // 1
    r.textDelta("a"); // 1 — setMode is private, not a frame
    r.textDelta("b"); // 1
    r.endStream(); // 1
    expect(r.frameStats().frames).toBe(4);
  });

  test("nested stream close counts as its own frame", () => {
    const r = new Renderer(true);
    r.status("x"); // endStream + status
    expect(r.frameStats().frames).toBe(2);
  });

  test("frames over FRAME_MS are slow, and maxMs tracks the worst", () => {
    const real = performance.now;
    let t = 0;
    performance.now = () => (t += FRAME_MS + 4); // every frame takes 20ms
    try {
      const r = new Renderer(true);
      r.blank(); // 1 frame each — no nested endStream, so maxMs stays one tick
      r.textDelta("x");
      r.resultLine("y");
      const s = r.frameStats();
      expect(s.frames).toBe(3);
      expect(s.slow).toBe(3);
      expect(s.maxMs).toBe(FRAME_MS + 4);
    } finally {
      performance.now = real;
    }
  });

  test("frameStats hands back a copy", () => {
    const r = new Renderer(true);
    r.blank();
    const s = r.frameStats();
    s.frames = 99;
    expect(r.frameStats().frames).toBe(1);
  });
});