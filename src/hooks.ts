import type { HookConfig } from "./types";
import { resolveShell, shellArgs, subprocessEnv } from "./util";

export const HOOK_EVENTS = new Set(["preToolUse", "postToolUse", "onCompact", "sessionStart", "sessionEnd"]);
const HOOK_TIMEOUT_MS = 10_000; // short timeout per the plan; per-hook `timeout` overrides

export type HookOpts = { matcher?: string; cwd?: string; signal?: AbortSignal; warn?: (msg: string) => void };
export type HookOutcome = { deny?: string; args?: any };

type HookResult = { code: number; stdout: string; stderr: string; error?: string };

// Runs every hook for `event` whose matcher (if set) equals opts.matcher.
// preToolUse is fail-closed: exit 2 denies with the hook's message, and any other
// non-zero exit, crash, or timeout also denies. Exit 0 may print {"args": {...}}
// to replace the tool's arguments (the caller re-validates them). Every other
// event is fail-open: failures only warn.
export async function runHooks(
  hooks: HookConfig[],
  event: string,
  payload: Record<string, any>,
  opts: HookOpts = {},
): Promise<HookOutcome> {
  const out: HookOutcome = {};
  const warn = opts.warn ?? (() => {});
  const matching = hooks.filter(
    (h) => h.event === event && (opts.matcher === undefined || !h.matcher || h.matcher === opts.matcher),
  );
  for (const h of matching) {
    const res = await runOne(h, event, payload, opts);
    if (event !== "preToolUse") {
      if (res.error) warn(`hook ${event} failed: ${res.error}`);
      else if (res.code !== 0) warn(`hook ${event} exited ${res.code}`);
      continue;
    }
    if (res.error) {
      out.deny = `preToolUse hook failed closed: ${res.error}`;
      break;
    }
    if (res.code === 2) {
      out.deny = (res.stderr || res.stdout).trim().slice(0, 500) || "hook denied (exit 2)";
      break;
    }
    if (res.code !== 0) {
      out.deny = `preToolUse hook failed closed: exit ${res.code}`;
      break;
    }
    const text = res.stdout.trim();
    if (text) {
      try {
        const j = JSON.parse(text);
        if (j && typeof j === "object" && j.args && typeof j.args === "object") {
          out.args = j.args;
          payload = { ...payload, args: j.args }; // later hooks in the chain see the effective args
        }
      } catch {
        // exit 0 with non-JSON stdout: allow, output ignored
      }
    }
  }
  return out;
}

async function runOne(
  h: HookConfig,
  event: string,
  payload: Record<string, any>,
  opts: HookOpts,
): Promise<HookResult> {
  if (opts.signal?.aborted) return { code: -1, stdout: "", stderr: "", error: "aborted" };
  // stdin goes in as data, not a pipe: a hook that exits before reading anything
  // (the common `exit 2` deny) must not EPIPE us.
  const input = new TextEncoder().encode(JSON.stringify({ hook_event_name: event, ...payload }));
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    // detached: the hook leads its own process group so timeout/abort can kill the
    // whole tree — a backgrounded grandchild holding the stdout pipe would otherwise
    // keep EOF (and this function) waiting past the deadline.
    proc = Bun.spawn(shellArgs(resolveShell(), h.command), {
      cwd: opts.cwd ?? process.cwd(),
      env: subprocessEnv(),
      stdin: input,
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
  } catch (err: any) {
    return { code: -1, stdout: "", stderr: "", error: `spawn failed: ${err.message}` };
  }
  const timeout = Number(h.timeout) > 0 ? Number(h.timeout) : HOOK_TIMEOUT_MS;
  let timedOut = false;
  let aborted = false;
  // shortcut: kill(-pid) covers the group; a grandchild that setsid()s out of it still
  // escapes — fine for v1, revisit if it ever bites.
  const killTree = () => {
    try {
      process.kill(-proc.pid, "SIGKILL");
    } catch {
      try { proc.kill(); } catch { /* already gone */ }
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    killTree();
  }, timeout);
  const onAbort = () => {
    aborted = true;
    killTree();
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) return { code: -1, stdout, stderr, error: `timed out after ${timeout}ms` };
    if (aborted) return { code: -1, stdout, stderr, error: "aborted" };
    return { code, stdout, stderr };
  } catch (err: any) {
    return { code: -1, stdout: "", stderr: "", error: String(err) };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}