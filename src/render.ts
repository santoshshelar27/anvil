const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";

const wrap = (code: string) => (s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = wrap("2");
const bold = wrap("1");
const red = wrap("31");
const green = wrap("32");
const yellow = wrap("33");
const cyan = wrap("36");
const gray = wrap("90");
const accent = wrap("38;5;209"); // warm Claude Code coral/amber accent

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const visibleLen = (s: string) => s.replace(ANSI_RE, "").length;
const termWidth = () => Math.max(48, Math.min((process.stdout.columns || 80) - 2, 96));

const TOOL_LABELS: Record<string, string> = {
  read: "Read",
  write: "Write",
  edit: "Edit",
  apply_patch: "Patch",
  bash: "Bash",
  bash_output: "Output",
  glob: "Glob",
  grep: "Grep",
  ls: "List",
  todo: "Todo",
  task: "Task",
  skill: "Skill",
};

const clipPlain = (s: string, max: number): string => (s.length > max ? s.slice(0, Math.max(0, max - 1)) + "…" : s);

export const FRAME_MS = 16; // §9.6 KPI: UI frame <16ms

export type FrameStats = { frames: number; slow: number; maxMs: number };

export function formatRule(label?: string): string {
  const w = termWidth();
  if (!label) return gray("─".repeat(w));
  const tag = ` ${label} `;
  const left = 2;
  const right = Math.max(2, w - left - visibleLen(tag));
  return `${gray("─".repeat(left))}${dim(tag)}${gray("─".repeat(right))}`;
}

export function formatBanner(info: { version: string; model: string; cwd: string; mode: string; sandbox: string }): string {
  const sandboxPart = info.sandbox !== "off" ? `  ${dim("·")}  ${dim("sandbox:")} ${green(info.sandbox)}` : "";
  const modeColor = info.mode === "full-auto" ? yellow(info.mode) : info.mode === "default" ? green(info.mode) : cyan(info.mode);
  const title = `${accent("✻")} ${bold("Anvil")} ${dim(`v${info.version}`)}`;
  const rawLines = [
    title,
    "",
    `${dim("model:")} ${info.model}  ${dim("·")}  ${dim("mode:")} ${modeColor}${sandboxPart}`,
    `${dim("cwd:  ")} ${info.cwd}`,
    "",
    `${dim("Try")} ${accent('"explain this repo"')}${dim(", or")} ${bold("/help")} ${dim("· Ctrl-C interrupts · /exit quits")}`,
  ];
  const inner = Math.min(Math.max(...rawLines.map(visibleLen), 56), termWidth() - 4);
  const top = accent(`╭${"─".repeat(inner + 2)}╮`);
  const bot = accent(`╰${"─".repeat(inner + 2)}╯`);
  const bar = accent("│");
  const clip = (line: string): string => {
    const v = visibleLen(line);
    if (v <= inner) return line + " ".repeat(inner - v);
    return clipPlain(line.replace(ANSI_RE, ""), inner);
  };
  return [top, ...rawLines.map(l => `${bar} ${clip(l)} ${bar}`), bot, ""].join("\n");
}

function wrapLine(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
  return out;
}

const stripControls = (s: string): string =>
  s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "") // OSC sequences
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "") // CSI sequences
    .replace(/\x1b[@-_]/g, "") // 2-byte escapes
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ""); // C0 controls except \t and \n

export function formatPermissionBox(tool: string, subject: string, preview: string): string {
  const w = Math.min(termWidth() - 4, 88);
  const label = TOOL_LABELS[tool] ?? tool;
  const maxSubj = Math.max(12, w - 10 - label.length);
  const safeSubject = stripControls(subject);
  const safePreview = stripControls(preview);
  const header = `${yellow("?")} ${bold("Allow")} ${cyan(label)}${safeSubject ? ` ${dim(clipPlain(safeSubject, maxSubj))}` : ""}`;
  // Wrap long commands instead of truncating so the user sees the full action before approving.
  const previewLines = (safePreview || "")
    .split("\n")
    .flatMap(l => wrapLine(l, w))
    .slice(0, 16);
  const footer = `${bold("[y]")} ${dim("allow once  ·")}  ${bold("[a]")} ${dim("always this session  ·")}  ${bold("[n]")} ${dim("deny")}  ${dim("(Enter = yes)")}`;
  const inner = Math.min(Math.max(visibleLen(header), visibleLen(footer), ...previewLines.map(visibleLen), 36), w);
  const top = gray(`╭${"─".repeat(inner + 2)}╮`);
  const mid = gray(`├${"─".repeat(inner + 2)}┤`);
  const bot = gray(`╰${"─".repeat(inner + 2)}╯`);
  const bar = gray("│");
  const pad = (s: string) => s + " ".repeat(Math.max(0, inner - visibleLen(s)));
  const stylePreview = (l: string): string => {
    if (!COLOR) return l;
    if (l.startsWith("+") || l.startsWith("*** Add")) return green(l);
    if (l.startsWith("-") || l.startsWith("*** Delete")) return red(l);
    if (l.startsWith("@@") || l.startsWith("*** Update")) return cyan(l);
    return dim(l);
  };
  const body = [
    `${bar} ${pad(header)} ${bar}`,
    ...(previewLines.length ? [mid, ...previewLines.map(l => `${bar} ${pad(stylePreview(l))} ${bar}`)] : []),
    mid,
    `${bar} ${pad(footer)} ${bar}`,
  ];
  return [top, ...body, bot].join("\n");
}

export function formatFooter(info: {
  model: string;
  cwd: string;
  mode: string;
  promptTokens: number;
  completionTokens: number;
  contextTokens?: number;
  turns: number;
  wallSecs: string;
  contextWindow?: number;
  reasoningEffort?: string;
  cost?: number | null;
}): string {
  const parts = [
    info.mode === "full-auto" ? yellow(info.mode) : info.mode === "default" ? green(info.mode) : cyan(info.mode),
  ];
  if (info.reasoningEffort) parts.push(`effort:${info.reasoningEffort}`);
  parts.push(`↑${fmtCompact(info.promptTokens)} ↓${fmtCompact(info.completionTokens)}`);
  parts.push(`${info.turns}t`);
  parts.push(`${info.wallSecs}s`);
  const ctxTok = info.contextTokens ?? 0;
  if (info.contextWindow && info.contextWindow > 0) {
    const pct = Math.min(100, Math.round((ctxTok / info.contextWindow) * 100));
    const width = 8;
    const filled = Math.min(width, Math.round((pct / 100) * width));
    const bar = "█".repeat(filled) + "░".repeat(width - filled);
    const label = `ctx [${bar}] ${pct}%`;
    parts.push(pct >= 80 ? red(label) : pct >= 55 ? yellow(label) : green(label));
  }
  if (info.cost !== undefined && info.cost !== null) parts.push(`$${info.cost.toFixed(4)}`);
  return `  ${dim(parts.join("  ·  "))}`;
}

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "?";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "k";
  return String(n);
}

// Updates the terminal window title bar via OSC 0 — permanently pinned by the OS at the top
// of macOS Terminal, iTerm2, VS Code, WSL2, and Windows Terminal. Never jumps into the middle
// of the screen, never vanishes during streaming, never duplicates in scrollback, and never
// disturbs readline or native copy-paste.
export class StatusBar {
  private active = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private getText: (() => string) | null = null;

  start(getText: () => string): void {
    if (!COLOR || !process.stdout.isTTY) return;
    this.active = true;
    this.getText = getText;
    this.render(getText());
    this.timer = setInterval(() => {
      if (this.active && this.getText) this.render(this.getText());
    }, 1000);
  }

  render(text: string): void {
    if (!this.active) return;
    const plain = text.replace(ANSI_RE, "").trim();
    process.stdout.write(`\x1b]0;Anvil  ·  ${plain}\x07`);
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    process.stdout.write(`\x1b]0;\x07`);
  }
}

// Lightweight line-level Markdown styling for streamed assistant text.
function formatInline(s: string): string {
  if (!COLOR) return s;
  return s
    .replace(/`([^`]+)`/g, (_m, code) => cyan(code))
    .replace(/\*\*([^*]+)\*\*/g, (_m, b) => bold(b));
}

function formatMarkdownLine(line: string, inFence: boolean): { text: string; inFence: boolean } {
  if (!COLOR) return { text: line, inFence };
  if (/^\s*```/.test(line)) {
    return { text: gray(line), inFence: !inFence };
  }
  if (inFence) return { text: dim(line), inFence };
  const h = /^(#{1,3})\s+(.+)$/.exec(line);
  if (h) return { text: h[1].length === 1 ? bold(accent(h[2])) : bold(h[2]), inFence };
  if (/^\s*[-*]\s+/.test(line)) {
    return { text: formatInline(line.replace(/^(\s*)[-*]\s+/, "$1• ")), inFence };
  }
  if (/^\s*---+\s*$/.test(line)) return { text: gray("─".repeat(Math.min(termWidth(), 60))), inFence };
  return { text: formatInline(line), inFence };
}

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

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class Renderer implements Ui {
  private mode: "text" | "reasoning" | null = null;
  private atLineStart = true;
  private lineBuf = "";
  private inFence = false;
  private spinTimer: ReturnType<typeof setInterval> | null = null;
  private spinIdx = 0;
  private spinActive = false;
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

  private clearSpinner(): void {
    if (this.spinTimer) {
      clearInterval(this.spinTimer);
      this.spinTimer = null;
    }
    if (this.spinActive) {
      if (!this.quiet && COLOR) process.stdout.write("\r\x1b[2K");
      this.spinActive = false;
      this.atLineStart = true;
    }
  }

  stopSpinner(): void {
    this.clearSpinner();
  }

  private out(s: string): void {
    if (!this.quiet && s) {
      process.stdout.write(s);
      this.atLineStart = s.endsWith("\n");
    }
  }

  private ensureLineStart(): void {
    if (!this.atLineStart) this.out("\n");
  }

  private flushLineBuf(): void {
    if (!this.lineBuf) return;
    const styled = formatMarkdownLine(this.lineBuf, this.inFence);
    this.inFence = styled.inFence;
    this.lineBuf = "";
    this.out(styled.text);
  }

  private setMode(m: "text" | "reasoning"): void {
    this.clearSpinner();
    if (this.mode !== m) {
      if (this.mode === "text") this.flushLineBuf();
      if (this.mode === "reasoning" && m === "text") {
        // Visually separate model thinking from the final answer.
        this.out(COLOR ? "\x1b[0m" : "");
        this.ensureLineStart();
        this.out("\n");
      } else if (this.mode) {
        this.out(COLOR ? "\x1b[0m" : "");
      }
      this.mode = m;
    }
  }

  reasoningDelta(_t: string): void {
    // Hidden in terminal so internal model thinking doesn't clutter the output.
    // The animated turn spinner stays active until visible text or a tool call arrives.
  }

  textDelta(t: string): void {
    this.setMode("text");
    if (!COLOR) {
      this.out(t);
      return;
    }
    this.lineBuf += t;
    let nl: number;
    while ((nl = this.lineBuf.indexOf("\n")) !== -1) {
      const line = this.lineBuf.slice(0, nl);
      this.lineBuf = this.lineBuf.slice(nl + 1);
      const styled = formatMarkdownLine(line, this.inFence);
      this.inFence = styled.inFence;
      this.out(styled.text + "\n");
    }
  }

  endStream(): void {
    this.clearSpinner();
    if (this.mode === "text") this.flushLineBuf();
    if (this.mode) {
      this.out(COLOR ? "\x1b[0m" : "");
      this.mode = null;
      this.inFence = false;
    }
  }

  toolBadge(name: string, summary: string): void {
    this.endStream();
    this.ensureLineStart();
    const label = TOOL_LABELS[name] ?? name;
    const argText = summary ? dim(`(${clipPlain(summary, Math.max(20, termWidth() - label.length - 8))})`) : "";
    this.out(`${green("●")} ${bold(label)}${argText}\n`);
  }

  resultLine(s: string): void {
    this.clearSpinner();
    this.ensureLineStart();
    this.out(dim(`  └ ${clipPlain(s, Math.max(20, termWidth() - 6))}\n`));
  }

  status(s: string): void {
    this.endStream();
    this.ensureLineStart();
    if (COLOR && !this.quiet && /^turn \d+/.test(s)) {
      this.spinActive = true;
      this.spinIdx = 0;
      const draw = () => {
        const frame = SPINNER_FRAMES[this.spinIdx++ % SPINNER_FRAMES.length];
        process.stdout.write(`\r\x1b[2K${accent(frame)} ${dim(s)}`);
      };
      draw();
      this.spinTimer = setInterval(draw, 80);
      this.atLineStart = false;
      return;
    }
    this.out(`${dim(`· ${s}`)}\n`);
  }

  warn(s: string): void {
    this.endStream();
    this.ensureLineStart();
    this.out(`${yellow("⚠")} ${s}\n`);
  }

  error(s: string): void {
    this.endStream();
    this.ensureLineStart();
    this.out(`${red("✗")} ${s}\n`);
  }

  blank(): void {
    this.clearSpinner();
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
