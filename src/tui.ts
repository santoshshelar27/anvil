// Zero-dependency full-screen alternate-screen TUI for Anvil (Claude Code / OpenCode style).
// Fixed 3-zone layout:
//   rows 1 .. (rows-4)   scrollable viewport (banner, messages, Markdown, tools, permission box)
//   row  rows-3          horizontal divider
//   row  rows-2          fixed `❯ ` input box (history, cursor editing, y/a/n permission input)
//   row  rows-1          horizontal divider
//   row  rows            permanently fixed single-line stats bar (updates live during streaming)
//
// Always restores raw mode and exits the alternate screen on close/exit/crash.
import { formatBanner, formatPermissionBox, type Ui, type FrameStats, FRAME_MS } from "./render";
import { rel, stripUnsafeAnsi, toSlash, walkFiles } from "./util";

const COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const wrap = (code: string) => (s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = wrap("2");
const bold = wrap("1");
const red = wrap("31");
const green = wrap("32");
const yellow = wrap("33");
const cyan = wrap("36");
const gray = wrap("90");
const accent = wrap("38;5;209");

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

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MAX_LINES = 5000;

const visLen = (s: string) => s.replace(ANSI_RE, "").length;
const clipPlain = (s: string, max: number) => (s.length > max ? s.slice(0, Math.max(0, max - 1)) + "…" : s);

// Wrap a single line (which may contain ANSI SGR codes) to `width` visible columns,
// breaking at spaces whenever possible so words don't split mid-word.
function wrapAnsiLine(line: string, width: number): string[] {
  const max = Math.max(12, width);
  if (visLen(line) <= max) return [line];
  const out: string[] = [];
  let cur = "";
  let curLen = 0;
  let activeCodes = "";
  let lastSpaceIdx = -1;
  let lastSpaceCodes = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      const m = /^\x1b\[[0-9;]*m/.exec(line.slice(i));
      if (m) {
        cur += m[0];
        activeCodes = m[0] === "\x1b[0m" ? "" : activeCodes + m[0];
        i += m[0].length;
        continue;
      }
    }
    const ch = line[i++];
    if (ch === " ") {
      lastSpaceIdx = cur.length;
      lastSpaceCodes = activeCodes;
    }
    if (curLen >= max) {
      if (lastSpaceIdx > 0) {
        const before = cur.slice(0, lastSpaceIdx);
        const after = cur.slice(lastSpaceIdx + 1);
        out.push(before + (lastSpaceCodes ? "\x1b[0m" : ""));
        cur = lastSpaceCodes + after;
        curLen = visLen(after);
        lastSpaceIdx = -1;
      } else {
        out.push(cur + (activeCodes ? "\x1b[0m" : ""));
        cur = activeCodes;
        curLen = 0;
      }
    }
    cur += ch;
    curLen++;
  }
  if (cur.length) out.push(cur);
  return out.length ? out : [""];
}

function formatInline(s: string): string {
  if (!COLOR) return s;
  return s
    .replace(/`([^`]+)`/g, (_m, code) => cyan(code))
    .replace(/\*\*([^*]+)\*\*/g, (_m, b) => bold(b));
}

const KW_RE = /\b(const|let|var|function|return|if|else|for|while|switch|case|break|continue|import|export|from|type|interface|class|async|await|try|catch|finally|throw|new|def|elif|True|False|None)\b/g;

function highlightCode(line: string): string {
  if (!COLOR) return line;
  const trimmed = line.trimStart();
  if (trimmed.startsWith("//") || trimmed.startsWith("#")) return gray(line);
  return line
    .replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g, m => green(m))
    .replace(KW_RE, m => cyan(m));
}

function formatMdLine(line: string, inFence: boolean): { text: string; inFence: boolean } {
  if (!COLOR) return { text: line, inFence };
  if (/^\s*```/.test(line)) return { text: gray(line), inFence: !inFence };
  if (inFence) return { text: highlightCode(line), inFence };
  const h = /^(#{1,3})\s+(.+)$/.exec(line);
  if (h) return { text: h[1].length === 1 ? bold(accent(h[2])) : bold(h[2]), inFence };
  // Markdown table rows and separator lines.
  if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) return { text: gray(line.replace(/-/g, "─").replace(/\|/g, "┼")), inFence };
  if (/^\s*\|.*\|\s*$/.test(line)) {
    const cells = line.split("|").map((c, idx, arr) => (idx === 0 || idx === arr.length - 1 ? c : formatInline(c)));
    return { text: cells.join(gray("│")), inFence };
  }
  if (/^\s*[-*]\s+/.test(line)) return { text: formatInline(line.replace(/^(\s*)[-*]\s+/, "$1• ")), inFence };
  if (/^\s*---+\s*$/.test(line)) return { text: gray("─".repeat(48)), inFence };
  return { text: formatInline(line), inFence };
}

export class FullScreenTui implements Ui {
  private lines: string[] = [""]; // logical lines in the transcript buffer
  private streamRaw = ""; // current unfinished line being streamed
  private inStream = false;
  private inFence = false;
  private scrollOffset = 0; // 0 = pinned to bottom; >0 = scrolled up by N visual rows

  private inputBuf = "";
  private cursor = 0;
  private cmdHistory: string[] = [];
  private histIdx = -1;
  private promptLabel = `${accent("❯")} `;

  private statusText = "";
  private spinActive = false;
  private spinIdx = 0;
  private spinTimer: ReturnType<typeof setInterval> | null = null;
  private barTimer: ReturnType<typeof setInterval> | null = null;
  private renderScheduled = false;
  private active = false;
  private wasRaw = false;
  private stats: FrameStats = { frames: 0, slow: 0, maxMs: 0 };

  private lineHandler: ((line: string) => void) | null = null;
  private sigintHandler: (() => void) | null = null;
  private closeHandler: (() => void) | null = null;
  private modeCycleHandler: (() => void) | null = null;
  private questionResolver: ((answer: string) => void) | null = null;
  private commandList: Array<{ name: string; desc: string }> = [];
  private fileCache: string[] = [];
  private fileCacheLoaded = false;
  private inPaste = false;
  private getFooter: () => string;

  private onData = (chunk: Buffer) => this.handleData(chunk.toString("utf8"));
  private onResize = () => this.scheduleRender();

  constructor(getFooter: () => string) {
    this.getFooter = getFooter;
  }

  frameStats(): FrameStats {
    return { ...this.stats };
  }

  start(bannerInfo: { version: string; model: string; cwd: string; mode: string; sandbox: string }): void {
    if (this.active) return;
    this.active = true;
    this.wasRaw = Boolean(process.stdin.isRaw);
    process.stdout.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h\x1b[?2004h\x1b[2J\x1b[1;1H");
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", this.onData);
    process.stdout.on("resize", this.onResize);

    // Seed the welcome banner as the top of the scrollable transcript.
    this.lines = formatBanner(bannerInfo).split("\n");
    this.scheduleRender();

    this.barTimer = setInterval(() => {
      if (this.active) this.scheduleRender();
    }, 1000);
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.stopSpinner();
    if (this.barTimer) {
      clearInterval(this.barTimer);
      this.barTimer = null;
    }
    process.stdin.removeListener("data", this.onData);
    process.stdout.removeListener("resize", this.onResize);
    if (process.stdin.isTTY) process.stdin.setRawMode(this.wasRaw);
    process.stdout.write("\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l");
  }

  onLine(fn: (line: string) => void): void {
    this.lineHandler = fn;
  }

  onSigint(fn: () => void): void {
    this.sigintHandler = fn;
  }

  onClose(fn: () => void): void {
    this.closeHandler = fn;
  }

  onModeCycle(fn: () => void): void {
    this.modeCycleHandler = fn;
  }

  setCommands(list: Array<{ name: string; desc: string }>): void {
    this.commandList = list;
  }

  private ensureFileCache(): void {
    if (this.fileCacheLoaded) return;
    this.fileCacheLoaded = true;
    const cwd = process.cwd();
    void (async () => {
      const found: string[] = [];
      for await (const f of walkFiles(cwd)) {
        found.push(toSlash(rel(cwd, f)));
        if (found.length >= 2000) break;
      }
      this.fileCache = found;
      if (this.active && this.activeAtQuery()) this.scheduleRender();
    })();
  }

  private activeAtQuery(): { start: number; query: string } | null {
    if (this.questionResolver) return null;
    const before = this.inputBuf.slice(0, this.cursor);
    const m = /(?:^|\s)@([^\s]*)$/.exec(before);
    if (!m) return null;
    return { start: before.length - m[1].length - 1, query: m[1].toLowerCase() };
  }

  private matchingFiles(): string[] {
    const q = this.activeAtQuery();
    if (!q) return [];
    this.ensureFileCache();
    if (!q.query) return this.fileCache.slice(0, 6);
    return this.fileCache
      .filter(f => f.toLowerCase().includes(q.query))
      .slice(0, 6);
  }

  private matchingCommands(): Array<{ name: string; desc: string }> {
    if (this.questionResolver) return [];
    if (!this.inputBuf.startsWith("/") || this.inputBuf.includes(" ")) return [];
    const prefix = this.inputBuf.slice(1).toLowerCase();
    return this.commandList.filter(c => c.name.startsWith(prefix)).slice(0, 6);
  }

  askLine(prompt: string): Promise<string> {
    this.promptLabel = prompt;
    this.inputBuf = "";
    this.cursor = 0;
    this.scheduleRender();
    return new Promise(resolve => {
      this.questionResolver = resolve;
    });
  }

  askPermission(preview: string, info: { tool: string; subject: string }): Promise<"once" | "always" | "deny"> {
    this.endStream();
    this.pushRawLines(formatPermissionBox(info.tool, info.subject, preview).split("\n"));
    this.scrollOffset = 0;
    const label = `${accent("❯")} ${dim("Choice [y/a/n]:")} `;
    return this.askLine(label).then(answer => {
      const a = answer.trim().toLowerCase();
      this.promptLabel = `${accent("❯")} `;
      this.scheduleRender();
      return a === "y" || a === "yes" || a === "" ? "once" : a === "a" || a === "always" ? "always" : "deny";
    });
  }

  echoUser(text: string): void {
    this.endStream();
    this.pushRawLines(["", `${accent("❯")} ${bold(text)}`, ""]);
    this.scrollOffset = 0;
    this.scheduleRender();
  }

  log(text: string): void {
    this.endStream();
    this.pushRawLines(text.split("\n"));
    this.scrollOffset = 0;
    this.scheduleRender();
  }

  stopSpinner(): void {
    if (this.spinTimer) {
      clearInterval(this.spinTimer);
      this.spinTimer = null;
    }
    this.spinActive = false;
    this.statusText = "";
    this.scheduleRender();
  }

  // --- Ui interface ---

  status(s: string): void {
    if (/^turn \d+/.test(s)) {
      this.statusText = s;
      if (!this.spinActive) {
        this.spinActive = true;
        this.spinIdx = 0;
        this.spinTimer = setInterval(() => {
          this.spinIdx = (this.spinIdx + 1) % SPINNER.length;
          this.scheduleRender();
        }, 80);
      }
      this.scheduleRender();
      return;
    }
    this.endStream();
    this.pushRawLines([dim(`· ${s}`)]);
    this.scheduleRender();
  }

  // Hidden in terminal so internal model thinking doesn't clutter the chat viewport.
  reasoningDelta(_t: string): void {}

  textDelta(t: string): void {
    this.stopSpinner();
    this.inStream = true;
    this.streamRaw += stripUnsafeAnsi(t);
    let nl: number;
    while ((nl = this.streamRaw.indexOf("\n")) !== -1) {
      const rawLine = this.streamRaw.slice(0, nl);
      this.streamRaw = this.streamRaw.slice(nl + 1);
      const styled = formatMdLine(rawLine, this.inFence);
      this.inFence = styled.inFence;
      this.lines[this.lines.length - 1] = styled.text;
      this.lines.push("");
    }
    if (this.streamRaw) {
      const styled = formatMdLine(this.streamRaw, this.inFence);
      this.lines[this.lines.length - 1] = styled.text;
    }
    this.trimLines();
    this.scrollOffset = 0;
    this.scheduleRender();
  }

  endStream(): void {
    if (!this.inStream) return;
    this.inStream = false;
    if (this.streamRaw) {
      const styled = formatMdLine(this.streamRaw, this.inFence);
      this.lines[this.lines.length - 1] = styled.text;
      this.streamRaw = "";
    }
    this.inFence = false;
    this.lines.push("");
    this.trimLines();
    this.scheduleRender();
  }

  toolBadge(name: string, summary: string): void {
    this.stopSpinner();
    this.endStream();
    const label = TOOL_LABELS[name] ?? name;
    const cols = process.stdout.columns || 80;
    const safe = stripUnsafeAnsi(summary);
    const argText = safe ? dim(`(${clipPlain(safe, Math.max(16, cols - label.length - 8))})`) : "";
    this.pushRawLines([`${green("●")} ${bold(label)}${argText}`]);
    this.scrollOffset = 0;
    this.scheduleRender();
  }

  resultLine(s: string): void {
    const cols = process.stdout.columns || 80;
    this.pushRawLines([dim(`  └ ${clipPlain(stripUnsafeAnsi(s), Math.max(16, cols - 6))}`), ""]);
    this.scrollOffset = 0;
    this.scheduleRender();
  }

  warn(s: string): void {
    this.stopSpinner();
    this.endStream();
    this.pushRawLines([`${yellow("⚠")} ${s}`]);
    this.scheduleRender();
  }

  error(s: string): void {
    this.stopSpinner();
    this.endStream();
    this.pushRawLines([`${red("✗")} ${s}`]);
    this.scheduleRender();
  }

  blank(): void {
    this.pushRawLines([""]);
    this.scheduleRender();
  }

  // --- internal buffer & rendering ---

  private pushRawLines(items: string[]): void {
    if (this.lines.length && this.lines[this.lines.length - 1] === "") this.lines.pop();
    this.lines.push(...items, "");
    this.trimLines();
  }

  private trimLines(): void {
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
  }

  private scheduleRender(): void {
    if (!this.active || this.renderScheduled) return;
    this.renderScheduled = true;
    queueMicrotask(() => {
      this.renderScheduled = false;
      this.renderNow();
    });
  }

  private renderNow(): void {
    if (!this.active) return;
    const t0 = performance.now();
    const rows = Math.max(8, process.stdout.rows || 24);
    const cols = Math.max(30, process.stdout.columns || 80);
    const cmdMenu = this.matchingCommands();
    const fileMenu = cmdMenu.length ? [] : this.matchingFiles();
    const menuRows = cmdMenu.length || fileMenu.length;
    const inputLines = this.inputBuf.split("\n");
    const visibleInputLines = Math.min(inputLines.length, 4);
    const viewRows = Math.max(3, rows - 3 - visibleInputLines - menuRows);

    // Build visual lines for the scrollable viewport.
    const visual: string[] = [];
    for (const l of this.lines) {
      if (l === "") visual.push("");
      else visual.push(...wrapAnsiLine(l, cols - 1));
    }
    if (this.spinActive && this.statusText) {
      visual.push(`${accent(SPINNER[this.spinIdx % SPINNER.length])} ${dim(this.statusText)}`);
    }

    const maxScroll = Math.max(0, visual.length - viewRows);
    if (this.scrollOffset > maxScroll) this.scrollOffset = maxScroll;
    const end = visual.length - this.scrollOffset;
    const start = Math.max(0, end - viewRows);
    const slice = visual.slice(start, end);

    const rule = gray("─".repeat(Math.max(10, cols - 1)));
    const footerPlain = this.getFooter().replace(ANSI_RE, "").trim();
    const scrollTag = this.scrollOffset > 0 ? `  ·  ↑${this.scrollOffset} (PgDn)` : "";
    const rightHint = "shift+tab: mode";
    const leftBudget = Math.max(10, cols - 5 - rightHint.length);
    const leftText = clipPlain(footerPlain + scrollTag, leftBudget);
    const gap = " ".repeat(Math.max(1, cols - 3 - leftText.length - rightHint.length));
    const showHint = cols >= 56;
    const barContent = showHint ? ` ${leftText}${gap}${rightHint} ` : ` ${clipPlain(footerPlain + scrollTag, Math.max(10, cols - 3))} `;
    const footerBar = `\x1b[48;5;236m\x1b[38;5;252m${barContent}\x1b[K\x1b[0m`;

    // Build one atomic frame so there is zero flicker or drift.
    let buf = "\x1b[?25l\x1b[1;1H";
    for (let r = 0; r < viewRows; r++) {
      buf += `${slice[r] ?? ""}\x1b[K\r\n`;
    }
    for (const item of cmdMenu) {
      const name = `/${item.name}`.padEnd(14);
      buf += `  ${cyan(name)} ${dim(clipPlain(item.desc, Math.max(10, cols - 20)))}\x1b[K\r\n`;
    }
    for (const f of fileMenu) {
      buf += `  ${green("@" + clipPlain(f, Math.max(10, cols - 6)))}\x1b[K\r\n`;
    }
    buf += `${rule}\x1b[K\r\n`;

    // Input area (supports multi-line input via Shift+Enter or trailing backslash).
    const promptVis = visLen(this.promptLabel);
    const maxInput = Math.max(10, cols - promptVis - 2);
    const beforeCur = this.inputBuf.slice(0, this.cursor).split("\n");
    const curLineIdx = beforeCur.length - 1;
    const curColInLine = beforeCur[curLineIdx].length;
    const firstShownLine = Math.max(0, Math.min(inputLines.length - visibleInputLines, curLineIdx - visibleInputLines + 1));
    const shownLines = inputLines.slice(firstShownLine, firstShownLine + visibleInputLines);
    const inputStartRow = rows - 2 - visibleInputLines + 1;
    let cursorCol = promptVis + 1;
    let cursorRow = inputStartRow;
    for (let idx = 0; idx < shownLines.length; idx++) {
      const lineIdx = firstShownLine + idx;
      const prefix = idx === 0 ? this.promptLabel : " ".repeat(promptVis);
      let shown = shownLines[idx];
      if (lineIdx === curLineIdx) {
        let col = curColInLine;
        if (shown.length > maxInput) {
          const offset = Math.max(0, col - maxInput + 1);
          shown = shown.slice(offset, offset + maxInput);
          col -= offset;
        }
        cursorRow = inputStartRow + idx;
        cursorCol = Math.min(cols, promptVis + col + 1);
      } else if (shown.length > maxInput) {
        shown = clipPlain(shown, maxInput);
      }
      buf += `${prefix}${shown}\x1b[K\r\n`;
    }
    buf += `${rule}\x1b[K\r\n`;
    buf += `${footerBar}\x1b[K`;

    // Place real terminal cursor back on the active input line.
    buf += `\x1b[${cursorRow};${cursorCol}H\x1b[?25h`;
    process.stdout.write(buf);

    const ms = performance.now() - t0;
    this.stats.frames++;
    if (ms > this.stats.maxMs) this.stats.maxMs = ms;
    if (ms > FRAME_MS) this.stats.slow++;
  }

  // --- keyboard handling ---

  private handleData(data: string): void {
    let i = 0;
    while (i < data.length) {
      const ch = data[i];
      // Bracketed paste start/end markers: insert pasted newlines literally instead of submitting.
      if (data.startsWith("\x1b[200~", i)) {
        this.inPaste = true;
        i += 6;
        continue;
      }
      if (data.startsWith("\x1b[201~", i)) {
        this.inPaste = false;
        i += 6;
        this.scheduleRender();
        continue;
      }
      if (this.inPaste) {
        const chPaste = ch === "\r" ? "\n" : ch;
        if (chPaste === "\n" || chPaste >= " ") {
          this.inputBuf = this.inputBuf.slice(0, this.cursor) + chPaste + this.inputBuf.slice(this.cursor);
          this.cursor++;
        }
        i++;
        continue;
      }
      // Ctrl-C
      if (ch === "\x03") {
        this.sigintHandler?.();
        i++;
        continue;
      }
      // Ctrl-D on empty buffer exits
      if (ch === "\x04" && this.inputBuf.length === 0 && !this.questionResolver) {
        this.closeHandler?.();
        return;
      }
      // Enter (trailing backslash inserts a newline for multi-line prompts)
      if (ch === "\r" || ch === "\n") {
        if (!this.questionResolver && this.cursor > 0 && this.inputBuf[this.cursor - 1] === "\\") {
          this.inputBuf = this.inputBuf.slice(0, this.cursor - 1) + "\n" + this.inputBuf.slice(this.cursor);
          this.scheduleRender();
          i++;
          continue;
        }
        const line = this.inputBuf;
        this.inputBuf = "";
        this.cursor = 0;
        this.histIdx = -1;
        if (this.questionResolver) {
          const resolve = this.questionResolver;
          this.questionResolver = null;
          resolve(line);
        } else {
          if (line.trim()) this.cmdHistory.push(line);
          this.lineHandler?.(line);
        }
        this.scheduleRender();
        i++;
        continue;
      }
      // Backspace
      if (ch === "\x7f" || ch === "\b") {
        if (this.cursor > 0) {
          this.inputBuf = this.inputBuf.slice(0, this.cursor - 1) + this.inputBuf.slice(this.cursor);
          this.cursor--;
        }
        this.scheduleRender();
        i++;
        continue;
      }
      // Ctrl-A / Ctrl-E / Ctrl-U / Ctrl-W
      if (ch === "\x01") { this.cursor = 0; this.scheduleRender(); i++; continue; }
      if (ch === "\x05") { this.cursor = this.inputBuf.length; this.scheduleRender(); i++; continue; }
      if (ch === "\x15") { this.inputBuf = this.inputBuf.slice(this.cursor); this.cursor = 0; this.scheduleRender(); i++; continue; }
      if (ch === "\x17") {
        const before = this.inputBuf.slice(0, this.cursor).replace(/\s+$/, "").replace(/\S+$/, "");
        this.inputBuf = before + this.inputBuf.slice(this.cursor);
        this.cursor = before.length;
        this.scheduleRender();
        i++;
        continue;
      }
      // Tab completes matching slash command or @file reference.
      if (ch === "\t") {
        const cmdMenu = this.matchingCommands();
        if (cmdMenu.length) {
          this.inputBuf = `/${cmdMenu[0].name}`;
          this.cursor = this.inputBuf.length;
          this.scheduleRender();
          i++;
          continue;
        }
        const at = this.activeAtQuery();
        const files = this.matchingFiles();
        if (at && files.length) {
          const inserted = `@${files[0]} `;
          this.inputBuf = this.inputBuf.slice(0, at.start) + inserted + this.inputBuf.slice(this.cursor);
          this.cursor = at.start + inserted.length;
          this.scheduleRender();
        }
        i++;
        continue;
      }
      // Escape sequences (SGR mouse wheel, Shift+Enter, Shift+Tab, arrows, PgUp/PgDn, Home/End, Delete)
      if (ch === "\x1b") {
        const rest = data.slice(i);
        // Shift+Enter (kitty / xterm modifyOtherKeys / fallback Esc+Enter) inserts newline.
        if (rest.startsWith("\x1b[13;2u") || rest.startsWith("\x1b[27;2;13~")) {
          const seqLen = rest.startsWith("\x1b[13;2u") ? 7 : 10;
          this.inputBuf = this.inputBuf.slice(0, this.cursor) + "\n" + this.inputBuf.slice(this.cursor);
          this.cursor++;
          this.scheduleRender();
          i += seqLen;
          continue;
        }
        // SGR mouse wheel events: button 64 = scroll up, 65 = scroll down.
        const mouse = /^\x1b\[<(\d+);\d+;\d+[Mm]/.exec(rest);
        if (mouse) {
          const code = Number(mouse[1]);
          if (code === 64) { this.scrollOffset += 3; this.scheduleRender(); }
          else if (code === 65) { this.scrollOffset = Math.max(0, this.scrollOffset - 3); this.scheduleRender(); }
          i += mouse[0].length;
          continue;
        }
        // Shift+Tab cycles permission mode.
        if (rest.startsWith("\x1b[Z")) {
          this.modeCycleHandler?.();
          this.scheduleRender();
          i += 3;
          continue;
        }
        if (rest.startsWith("\x1b[5~")) { this.scrollOffset += 8; this.scheduleRender(); i += 4; continue; } // PgUp
        if (rest.startsWith("\x1b[6~")) { this.scrollOffset = Math.max(0, this.scrollOffset - 8); this.scheduleRender(); i += 4; continue; } // PgDn
        if (rest.startsWith("\x1b[A")) { // Up arrow
          if (this.cmdHistory.length) {
            if (this.histIdx === -1) this.histIdx = this.cmdHistory.length - 1;
            else if (this.histIdx > 0) this.histIdx--;
            this.inputBuf = this.cmdHistory[this.histIdx];
            this.cursor = this.inputBuf.length;
          }
          this.scheduleRender();
          i += 3;
          continue;
        }
        if (rest.startsWith("\x1b[B")) { // Down arrow
          if (this.histIdx !== -1) {
            if (this.histIdx < this.cmdHistory.length - 1) {
              this.histIdx++;
              this.inputBuf = this.cmdHistory[this.histIdx];
            } else {
              this.histIdx = -1;
              this.inputBuf = "";
            }
            this.cursor = this.inputBuf.length;
          }
          this.scheduleRender();
          i += 3;
          continue;
        }
        if (rest.startsWith("\x1b[C")) { if (this.cursor < this.inputBuf.length) this.cursor++; this.scheduleRender(); i += 3; continue; } // Right
        if (rest.startsWith("\x1b[D")) { if (this.cursor > 0) this.cursor--; this.scheduleRender(); i += 3; continue; } // Left
        if (rest.startsWith("\x1b[H") || rest.startsWith("\x1bOH")) { this.cursor = 0; this.scheduleRender(); i += 3; continue; } // Home
        if (rest.startsWith("\x1b[F") || rest.startsWith("\x1bOF")) { this.cursor = this.inputBuf.length; this.scheduleRender(); i += 3; continue; } // End
        if (rest.startsWith("\x1b[3~")) {
          if (this.cursor < this.inputBuf.length) {
            this.inputBuf = this.inputBuf.slice(0, this.cursor) + this.inputBuf.slice(this.cursor + 1);
          }
          this.scheduleRender();
          i += 4;
          continue;
        }
        // Skip unknown escape sequence cleanly.
        const m = /^\x1b\[[0-9;?]*[ -/]*[@-~]/.exec(rest);
        i += m ? m[0].length : 1;
        continue;
      }
      // Printable character (supports pasted multi-char chunks cleanly via slice loop).
      if (ch >= " ") {
        this.inputBuf = this.inputBuf.slice(0, this.cursor) + ch + this.inputBuf.slice(this.cursor);
        this.cursor++;
        this.scheduleRender();
      }
      i++;
    }
  }
}
