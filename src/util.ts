import path from "node:path";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";

// --- env ---

// Provider credentials anvil loads from the environment (see config.ts: ANVIL_API_KEY,
// SPLASH_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY). They must not reach a child process:
// the bash tool's stdout becomes model context and session log, and MCP servers are
// third-party code. A build or server that genuinely needs one can set it in its own env.
// shortcut: a fixed list, so a future provider key added to config.ts must be added here too;
// upgrade to a name-pattern filter if a credential ever leaks from an unlisted variable.
const CREDENTIAL_ENV = [
  "ANVIL_API_KEY",
  "SPLASH_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "COHERE_API_KEY",
  "MISTRAL_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "TOGETHER_API_KEY",
  "HF_TOKEN",
];

const CREDENTIAL_ENV_RE = /(?:_API_KEY|_TOKEN|_SECRET|_PASSWORD|SECRET_ACCESS_KEY|AUTH_TOKEN)$/i;

export function subprocessEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { ...process.env };
  for (const k of CREDENTIAL_ENV) delete env[k];
  for (const k of Object.keys(env)) {
    if (CREDENTIAL_ENV_RE.test(k)) delete env[k];
  }
  return Object.assign(env, extra);
}

// Kill a spawned child and its entire process tree on both POSIX and Windows.
// Windows has no negative-PID process-group kill, so use `taskkill /T /F /PID`.
export function killProcessTree(proc: { pid: number; kill: () => void }): void {
  if (process.platform === "win32") {
    try {
      Bun.spawnSync(["taskkill", "/T", "/F", "/PID", String(proc.pid)], { stdout: "ignore", stderr: "ignore" });
      return;
    } catch {
      /* fall through to direct kill */
    }
  } else {
    try {
      process.kill(-proc.pid, "SIGKILL");
      return;
    } catch {
      /* fall through to direct kill */
    }
  }
  try { proc.kill(); } catch { /* already gone */ }
}

// --- paths ---

export function toSlash(p: string): string {
  // shortcut: splits on backslash too, so a POSIX filename containing "\" would mis-split; fine for the paths anvil touches.
  return p.split(/[\\/]/).join("/");
}

export function rel(cwd: string, p: string): string {
  return path.relative(cwd, p) || ".";
}

// True when p is not inside cwd. protectedPathReason blocks credentials and system paths but
// nothing else, so without this a write reaches anywhere the user can write (~/.zshrc, a
// sibling project). Callers must pass an already-resolved p: an absolute input is allowed
// because resolve() joined it to cwd, which is exactly what makes it land outside as "..".
export function escapesWorkspace(cwd: string, p: string): boolean {
  const escaped = (a: string, b: string): boolean => {
    const r = rel(a, b);
    return r === "." || r === ".." || r.startsWith(".." + path.sep) || path.isAbsolute(r);
  };
  if (escaped(cwd, p)) return true;
  // rel() is lexical, so a symlink planted inside cwd points outside it while the OS writes
  // outside. Resolve the nearest existing ancestor of both sides and re-check — the same
  // technique protectedPathReason uses, for the same reason.
  let b = p;
  let suffix = "";
  while (true) {
    try {
      // lstatSync detects dangling symlinks and symlink loops (unlike existsSync,
      // which returns false for broken symlinks and would walk up to a safe parent).
      lstatSync(b);
      break;
    } catch {
      const parent = path.dirname(b);
      if (parent === b) break;
      suffix = path.sep + path.basename(b) + suffix;
      b = parent;
    }
  }
  try {
    return escaped(realpathSync(cwd), realpathSync(b) + suffix);
  } catch {
    // Fail closed: if we cannot resolve the real path (including dangling symlinks
    // or symlink loops), treat it as escaping the workspace.
    return true;
  }
}

// --- globs & permission patterns ---

export function globToRegex(glob: string): RegExp {
  let src = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        src += "(?:.*/)?"; // **/ matches zero or more directories
        i++;
      } else {
        src += ".*";
      }
    } else if (c === "*") src += "[^/]*";
    else if (c === "?") src += "[^/]";
    else if ("\\^$+.()|[]{}".includes(c)) src += "\\" + c;
    else src += c;
  }
  return new RegExp(`^${src}$`);
}

// True when a bash command uses shell chaining, substitution, redirection, or
// newlines — allow rules must not auto-approve these.
export function hasShellMeta(command: string): boolean {
  return /(?:[;&|`>\r\n]|\$\()/.test(command);
}

// Patterns look like `bash(git *)` or a bare tool name.
export function matchAllowPattern(pattern: string, tool: string, subject: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  const m = /^([A-Za-z_]+)\((.*)\)$/.exec(p);
  if (!m) return p === tool;
  if (m[1] !== tool) return false;
  const g = m[2].trim();
  if (g === "*") return true;
  return globToRegex(g).test(subject) || globToRegex(g).test(toSlash(subject));
}

// Strip non-SGR escape sequences (cursor movement, screen clear, OSC 52 clipboard,
// alt-screen switches) and C0 control chars (keeping \t and \n) from untrusted text.
export function stripUnsafeAnsi(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "") // OSC sequences
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "") // CSI sequences
    .replace(/\x1b[@-_]/g, "") // 2-byte escapes
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

// --- text ---

export function truncate(text: string, cap: number): string {
  if (text.length <= cap) return text;
  const removed = text.length - cap;
  const head = Math.floor(cap * 0.7);
  const tail = cap - head;
  return text.slice(0, head) + `\n\n[... truncated ${removed} chars ...]\n\n` + text.slice(text.length - tail);
}

export function countOccurrences(text: string, sub: string): number {
  if (!sub) return 0;
  let n = 0;
  let i = text.indexOf(sub);
  while (i !== -1) {
    n++;
    i = text.indexOf(sub, i + sub.length);
  }
  return n;
}

export function fmtTokens(n: number): string {
  if (!Number.isFinite(n)) return "?";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "k";
  return String(n);
}

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// --- file walking ---

export const SKIP_DIRS = new Set([
  ".git", "node_modules", "__pycache__", ".venv", "venv", ".cache",
  ".next", ".nuxt", ".turbo", ".parcel-cache", "coverage", ".tox",
]);

// Root .gitignore only, basenames only (entries with "/" are directory-scoped
// and would need per-dir matching; skipped rather than guessed at).
export async function gitignoreBasenames(root: string): Promise<Set<string>> {
  const names = new Set<string>();
  try {
    const text = await Bun.file(path.join(root, ".gitignore")).text();
    for (const line of text.split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#") || t.startsWith("!") || t.includes("/")) continue;
      names.add(t.replace(/\/$/, ""));
    }
  } catch {
    /* no .gitignore */
  }
  return names;
}

export async function* walkFiles(root: string): AsyncGenerator<string> {
  const ignore = await gitignoreBasenames(root);
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let count = 0;
  while (queue.length) {
    const { dir, depth } = queue.shift()!;
    if (depth > 40) continue;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !ignore.has(e.name)) {
          queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
        }
      } else if (e.isFile()) {
        if (ignore.has(e.name)) continue;
        yield path.join(dir, e.name);
        if (++count >= 50_000) return;
      }
    }
  }
}

// --- safety ---

export function protectedPathReason(p: string): string | null {
  const direct = protectedPathCheck(p);
  if (direct) return direct;
  // path.resolve is lexical and does not follow symlinks, so a planted `link -> ~/.ssh`
  // names a path outside every rule below while the OS reads or writes inside it. Resolve
  // the nearest existing ancestor — a missing tail cannot be realpath'd on its own — and
  // re-check the real path.
  // shortcut: lexical against a symlink swapped in after this check; the P3 sandbox covers that.
  let cur = p;
  let suffix = "";
  while (true) {
    try {
      lstatSync(cur);
      break;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      suffix = path.sep + path.basename(cur) + suffix;
      cur = parent;
    }
  }
  try {
    return protectedPathCheck(realpathSync(cur) + suffix);
  } catch {
    // Fail closed on unresolvable symlinks (dangling or ELOOP).
    return "unresolvable path";
  }
}

function protectedPathCheck(p: string): string | null {
  // Collapse repeated slashes (//etc names /etc) and compare case-insensitively: macOS
  // volumes are case-insensitive by default, so /ETC/hosts and //etc/hosts are the same file.
  // shortcut: this also blocks case variants on case-sensitive Linux volumes, a false
  // positive nobody can be relying on; upgrade if a real user reports one.
  const s = toSlash(p).replace(/\/{2,}/g, "/").toLowerCase();
  const segs = s.split("/");
  if (segs.includes(".git")) return "inside .git directory";
  const base = segs[segs.length - 1];
  if (/^\.env($|.)/.test(base) || base === ".anvil.env") return "dotenv secret file";
  const home = toSlash(homedir()).toLowerCase();
  if (s.startsWith(home + "/")) {
    const rest = s.slice(home.length + 1);
    for (const d of [".ssh/", ".aws/", ".gnupg/", ".kube/", ".config/gcloud/", ".azure/", ".anvil/", ".docker/", ".config/gh/", ".claude/"]) {
      if (rest.startsWith(d)) return `credential directory ~/${d.replace(/\/$/, "")}`;
    }
    for (const f of [".npmrc", ".netrc", ".git-credentials"]) {
      if (rest === f) return `credential file ~/${f}`;
    }
  }
  if (/^\/root(\/|$)/.test(s)) return "root home directory";
  // /etc is a symlink to /private/etc on macOS, so both spellings name the same file.
  if (/^\/(private\/)?(etc|bin|sbin|usr|dev|proc|sys)(\/|$)/.test(s)) return "system path";
  if (/^\/(private\/)?(system|library)(\/|$)/.test(s)) return "macOS system path";
  return null;
}

// --- shell ---

let cachedShell: string | null = null;

// Test seam only: ANVIL_SHELL is read once, so a suite that pins it needs the cache cleared
// to scope the pin to itself instead of leaking it into every later suite.
export function resetShellCache(): void {
  cachedShell = null;
}

export function resolveShell(): string {
  if (cachedShell) return cachedShell;
  const override = process.env.ANVIL_SHELL;
  if (override) {
    cachedShell = override;
    return cachedShell;
  }
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
      "C:\\msys64\\usr\\bin\\bash.exe",
    ];
    for (const c of candidates) {
      if (existsSync(c)) {
        cachedShell = c;
        return cachedShell;
      }
    }
    cachedShell = "powershell";
    return cachedShell;
  }
  cachedShell = process.env.SHELL || "/bin/sh";
  return cachedShell;
}

export function estimateCost(usage: { prompt_tokens: number; completion_tokens: number }, provider: { input_price?: number; output_price?: number }): number | null {
  if (provider.input_price === undefined || provider.output_price === undefined) return null;
  return (usage.prompt_tokens * provider.input_price + usage.completion_tokens * provider.output_price) / 1_000_000;
}

export function shellArgs(shell: string, command: string): string[] {
  const base = toSlash(shell).split("/").pop()!.toLowerCase();
  if (base.includes("powershell") || base === "pwsh") return [shell, "-NoProfile", "-Command", command];
  if (base === "cmd") return [shell, "/c", command];
  return [shell, "-c", command];
}

// --- /init ---

// Markers and top-level shape only. The point is to stop the model guessing at the stack,
// not to pretend we analysed code we have not read.
export async function initAgentsMd(cwd: string): Promise<string> {
  const name = path.basename(path.resolve(cwd));
  const markers: Array<[string, string]> = [
    ["package.json", "Node/TypeScript"], ["tsconfig.json", "TypeScript"], ["bun.lockb", "Bun"],
    ["Cargo.toml", "Rust"], ["go.mod", "Go"], ["pyproject.toml", "Python"],
    ["requirements.txt", "Python"], ["Gemfile", "Ruby"], ["pom.xml", "Java/Maven"],
  ];
  const stack: string[] = [];
  for (const [file, label] of markers) if (existsSync(path.join(cwd, file))) stack.push(`${label} (\`${file}\`)`);

  // Hidden and SKIP_DIRS entries are noise here: dotfiles are config, SKIP_DIRS is build output.
  const dirs: string[] = [];
  try {
    for (const e of await readdir(cwd, { withFileTypes: true }))
      if (e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name)) dirs.push(e.name);
  } catch { /* unreadable cwd: layout section stays out */ }

  let testCmd = "";
  try {
    const t = (await Bun.file(path.join(cwd, "package.json")).json())?.scripts?.test;
    // The bun/npm scaffolding placeholders are not a test command.
    if (typeof t === "string" && !/no test specified|exit 0/.test(t)) testCmd = t;
  } catch { /* no package.json */ }

  const lines = [`# ${name}`, ""];
  lines.push("## Stack", ...(stack.length ? stack.map(s => `- ${s}`) : ["- (no recognised markers — fill this in)"]), "");
  if (dirs.length) lines.push("## Layout", ...dirs.sort().map(d => `- \`${d}/\``), "");
  if (testCmd) lines.push("## Commands", `- test: \`${testCmd}\``, "");
  lines.push("## Conventions", "- (add the rules this repo expects; buildSystemPrompt reads this file)");
  return lines.join("\n").trimEnd() + "\n";
}