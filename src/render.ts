const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";

const wrap = (code: string) => (s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = wrap("2");
const bold = wrap("1");
const red = wrap("31");
const yellow = wrap("33");
const cyan = wrap("36");

export const FRAME_MS = 16; // §9.6 KPI: UI frame <16ms

export type FrameStats = { frames: number; slow: number; maxMs: number };

export interface Ui {
  status(s: string): void;
  textDelta(t: string): void;
  reasoningDelta(t: string): void;
  endStream(): void;
  toolBadge(name: string, summary: string): void;
  resultLine(s: string): void;
  warn(s: string): void;
  error(s: string): void;
  blank(): void;
  frameStats?(): FrameStats; // Renderer only; silentUi has no frames to measure
}

export class Renderer implements Ui {
  private mode: "text" | "reasoning" | null = null;
  private stats: FrameStats = { frames: 0, slow: 0, maxMs: 0 };

  constructor(private quiet = false) {
    // One public Ui call = one frame, timed against the <16ms KPI (§9.6).
    // Methods that close the stream first (status, warn, …) count the nested
    // endStream as its own frame — each is a separate terminal write.
    for (const k of ["status", "textDelta", "reasoningDelta", "endStream", "toolBadge", "resultLine", "warn", "error", "blank"] as const) {
      const fn = (this as any)[k].bind(this) as (...a: any[]) => void;
      (this as any)[k] = (...a: any[]) => {
        const t0 = performance.now();
        fn(...a);
        const ms = performance.now() - t0;
        this.stats.frames++;
        if (ms > this.stats.maxMs) this.stats.maxMs = ms;
        if (ms > FRAME_MS) this.stats.slow++;
      };
    }
  }

  frameStats(): FrameStats {
    return { ...this.stats };
  }

  private out(s: string): void {
    if (!this.quiet) process.stdout.write(s);
  }

  private setMode(m: "text" | "reasoning"): void {
    if (this.mode !== m) {
      if (this.mode) this.out("\x1b[0m");
      this.mode = m;
    }
  }

  reasoningDelta(t: string): void {
    this.setMode("reasoning");
    this.out(dim(t));
  }

  textDelta(t: string): void {
    this.setMode("text");
    this.out(t);
  }

  endStream(): void {
    if (this.mode) {
      this.out("\x1b[0m");
      this.mode = null;
    }
  }

  toolBadge(name: string, summary: string): void {
    this.endStream();
    this.out(`\n${cyan("⚙")} ${bold(name)} ${dim(summary)}`);
  }

  resultLine(s: string): void {
    this.out(dim(`  ↳ ${s}`));
  }

  status(s: string): void {
    this.endStream();
    this.out(dim(`· ${s}`));
  }

  warn(s: string): void {
    this.endStream();
    this.out(`${yellow("⚠")} ${s}\n`);
  }

  error(s: string): void {
    this.endStream();
    this.out(`${red("✗")} ${s}\n`);
  }

  blank(): void {
    this.out("\n");
  }
}

// Headless JSON mode: everything is swallowed so stdout stays pure JSON.
export const silentUi: Ui = {
  status() {},
  textDelta() {},
  reasoningDelta() {},
  endStream() {},
  toolBadge() {},
  resultLine() {},
  warn() {},
  error() {},
  blank() {},
};