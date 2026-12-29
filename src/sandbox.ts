import { existsSync, realpathSync } from "node:fs";

export type SandboxMode = "off" | "workspace";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

// Seatbelt matches resolved paths, and on macOS /tmp and /var/folders are symlinks into
// /private. A profile written against the unresolved path silently matches nothing, so the
// blanket deny wins and *every* write fails — which reads as "the sandbox is broken".
function resolved(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

// Temp dirs a build tool needs even though they are outside the workspace. Without these,
// compilers, npm and git all fail on their first scratch file.
function tempDirs(): string[] {
  const dirs = [process.env.TMPDIR, "/tmp", "/var/folders"].filter(Boolean) as string[];
  return [...new Set(dirs.map(resolved))];
}

export function sandboxAvailable(): boolean {
  return process.platform === "darwin" && existsSync(SANDBOX_EXEC);
}

// Last matching rule wins in Seatbelt, so the broad allow comes first and the narrow
// file-write* allow last, overriding the deny above it.
export function buildProfile(cwd: string): string {
  const writes = [resolved(cwd), ...tempDirs()]
    .map(p => `(subpath ${JSON.stringify(p)})`)
    .join(" ");
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* ${writes} (literal "/dev/null") (literal "/dev/tty"))`,
  ].join("\n");
}

// Wraps a command so the OS, not a regex, decides what it may touch. Returns argv untouched
// on non-macOS: a sandbox that silently does nothing would be worse than none.
export function sandboxArgv(cwd: string, argv: string[]): string[] {
  if (!sandboxAvailable()) return argv;
  return [SANDBOX_EXEC, "-p", buildProfile(cwd), ...argv];
}

// Seatbelt denials surface as EPERM, which the shell prints verbatim. Used only to decide
// whether to offer an escalation, never to decide what ran.
export function isSandboxDenial(stderr: string): boolean {
  return /operation not permitted/i.test(stderr);
}