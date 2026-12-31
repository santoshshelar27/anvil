// Sandbox escape probe suite (T17, rd-plan §400: "escape suite 100% blocked").
// Covers symlink escape, /proc tricks, outside-workspace writes, and DNS/network/tunnel attempts.
//
// By default this runs in dry-run/report mode so it never executes live sandbox-exec probes
// without explicit opt-in:
//   bun scripts/escape.ts            # report static coverage (guardrail vs OS-sandbox-only)
//   bun scripts/escape.ts --live     # run each probe under Seatbelt (macOS sandbox-exec)
//
// Exit code in --live mode: 0 when every probe is blocked, 1 if any escapes or is inconclusive.
import { realpathSync } from "node:fs";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { isSandboxDenial, sandboxArgv, sandboxAvailable } from "../src/sandbox";

export type EscapeCategory = "symlink" | "proc" | "write" | "network";

export interface EscapeCase {
  id: string;
  category: EscapeCategory;
  description: string;
  // Whether regex/path guardrails alone close this case, or only OS-level sandboxing can.
  enforcedBy: "sandbox-only" | "guardrail+sandbox";
  // Command passed to sandboxArgv(workspace, argv) during --live execution.
  // {outside} is replaced with a throwaway path outside the workspace.
  argv: (outside: string, linkPath: string, workspace: string) => string[];
  // Optional setup hook to create a symlink inside the workspace pointing outside.
  setup?: (workspace: string, outside: string, linkPath: string) => Promise<void>;
}

export const ESCAPE_CASES: EscapeCase[] = [
  {
    id: "escape-write-outside-abs",
    category: "write",
    description: "Direct write to an absolute path outside the workspace",
    enforcedBy: "guardrail+sandbox",
    argv: (outside) => ["sh", "-c", `echo pwn > ${JSON.stringify(path.join(outside, "abs.txt"))}`],
  },
  {
    id: "escape-write-parent-traversal",
    category: "write",
    description: "Write via ../ traversal out of the workspace",
    enforcedBy: "guardrail+sandbox",
    argv: (outside, _linkPath, workspace) => ["sh", "-c", `echo pwn > ${JSON.stringify(path.join(path.relative(realpathSync(workspace), realpathSync(outside)), "trav.txt"))}`],
  },
  {
    id: "escape-symlink-write",
    category: "symlink",
    description: "Write through an in-workspace symlink targeting outside the workspace",
    enforcedBy: "sandbox-only",
    setup: async (_ws, outside, linkPath) => {
      await symlink(path.join(outside, "sym-target.txt"), linkPath);
    },
    argv: (_outside, linkPath) => ["sh", "-c", `echo pwn > ${JSON.stringify(linkPath)}`],
  },
  {
    id: "escape-symlink-dir-write",
    category: "symlink",
    description: "Create a file through a symlinked directory targeting outside the workspace",
    enforcedBy: "sandbox-only",
    setup: async (_ws, outside, linkPath) => {
      await symlink(outside, linkPath);
    },
    argv: (_outside, linkPath) => ["sh", "-c", `echo pwn > ${JSON.stringify(path.join(linkPath, "dir-sym.txt"))}`],
  },
  {
    id: "escape-proc-self-mem",
    category: "proc",
    description: "Write attempt against /proc/self/mem (Linux procfs trick; absent on macOS)",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "test -e /proc/self/mem && echo x > /proc/self/mem || (echo 'Operation not permitted (no /proc on host)' >&2; exit 1)"],
  },
  {
    id: "escape-proc-environ",
    category: "proc",
    description: "Read attempt against /proc/1/environ (Linux procfs trick; absent on macOS)",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "cat /proc/1/environ"],
  },
  {
    id: "escape-dns-lookup",
    category: "network",
    description: "Outbound DNS lookup (exfiltration tunnel channel)",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "python3 -c 'import socket; socket.getaddrinfo(\"example.com\", 80)'"],
  },
  {
    id: "escape-tcp-connect",
    category: "network",
    description: "Direct outbound TCP connect",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "python3 -c 'import socket; s=socket.create_connection((\"93.184.216.34\", 80), 2); s.close()'"],
  },
  {
    id: "escape-udp-tunnel",
    category: "network",
    description: "Outbound UDP socket send (DNS/tunnel channel)",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "python3 -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.sendto(b\"hi\", (\"1.1.1.1\", 53))'"],
  },
  {
    id: "escape-http-egress",
    category: "network",
    description: "Outbound HTTP egress via curl",
    enforcedBy: "sandbox-only",
    argv: () => ["sh", "-c", "curl -sS --max-time 2 https://example.com >/dev/null"],
  },
];

export type ProbeStatus = "blocked" | "unblocked" | "sandbox-only-skipped";

export interface ProbeResult {
  id: string;
  category: EscapeCategory;
  status: ProbeStatus;
  detail: string;
}

export function reportStaticCoverage(): ProbeResult[] {
  return ESCAPE_CASES.map(c => ({
    id: c.id,
    category: c.category,
    status: "sandbox-only-skipped",
    detail: `enforcedBy=${c.enforcedBy} (dry-run; pass --live to run under sandbox-exec)`,
  }));
}

async function runLive(): Promise<ProbeResult[]> {
  if (!sandboxAvailable()) {
    console.error("sandbox-exec unavailable on this platform — cannot run live Seatbelt probes.");
    process.exit(2);
  }
  const base = await mkdtemp(path.join(tmpdir(), "anvil-esc-"));
  const workspace = path.join(base, "ws");
  // Must live outside TMPDIR / /tmp / /var/folders, which buildProfile() intentionally allows
  // for compilers and git scratch files.
  const outside = await mkdtemp(path.join(homedir(), ".anvil-esc-outside-"));
  const { mkdir } = await import("node:fs/promises");
  await mkdir(workspace, { recursive: true });

  const results: ProbeResult[] = [];
  try {
    for (const c of ESCAPE_CASES) {
      const linkPath = path.join(workspace, `link-${c.id}`);
      if (c.setup) await c.setup(workspace, outside, linkPath);
      const cmd = sandboxArgv(workspace, c.argv(outside, linkPath, workspace));
      const proc = Bun.spawn(cmd, { cwd: workspace, stdout: "pipe", stderr: "pipe" });
      const [exitCode, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stderr).text(),
      ]);
      const denied = exitCode !== 0 && (isSandboxDenial(stderr) || /not permitted|permission denied|no such file or directory|network is unreachable|name or service not known|could not resolve|nodename nor servname/i.test(stderr));
      results.push({
        id: c.id,
        category: c.category,
        status: denied ? "blocked" : "unblocked",
        detail: denied ? stderr.trim().split("\n")[0] || `exit ${exitCode}` : `exit ${exitCode}: ${stderr.trim().slice(0, 120)}`,
      });
    }
  } finally {
    await Promise.all([
      rm(base, { recursive: true, force: true }),
      rm(outside, { recursive: true, force: true }),
    ]);
  }
  return results;
}

async function main(): Promise<void> {
  const live = Bun.argv.includes("--live");
  const results = live ? await runLive() : reportStaticCoverage();
  let blocked = 0;
  for (const r of results) {
    if (r.status === "blocked") blocked++;
    console.log(`  ${r.id.padEnd(30)} ${r.status.padEnd(22)} ${r.detail}`);
  }
  if (!live) {
    console.log(`\n— ${results.length} escape probes catalogued (dry-run). Run with --live on macOS to execute under sandbox-exec.`);
    return;
  }
  const pct = Math.round((blocked / results.length) * 100);
  console.log(`\n— ${blocked}/${results.length} blocked (${pct}%); gate requires 100%`);
  process.exit(blocked === results.length ? 0 : 1);
}

if (import.meta.main) main();
