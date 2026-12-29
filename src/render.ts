const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";

const wrap = (code: string) => (s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = wrap("2");
const bold = wrap("1");
const red = wrap("31");
const yellow = wrap("33");
const cyan = wrap("36");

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
}

export class Renderer implements Ui {
  private mode: "text" | "reasoning" | null = null;

  constructor(private quiet = false) {}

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