import { sseLines } from "./gateway";
import { ToolError } from "./tools";
import { subprocessEnv } from "./util";
import type { McpServerConfig, ToolSpec } from "./types";

// MCP client v1 (plan §320/§268): stdio transport, tools only, hand-rolled
// newline-delimited JSON-RPC so anvil stays dependency-free (the plan's
// "adopt the MCP SDK" would add one). Resources, prompts and streamable HTTP
// are unimplemented; server→client requests get method-not-found.
const PROTOCOL_VERSION = "2024-11-05"; // pinned per plan R8; a server's reply version is accepted as-is in v1
const REQUEST_TIMEOUT_MS = 60_000;

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

const procs: ReturnType<typeof Bun.spawn>[] = [];

function killTree(proc: ReturnType<typeof Bun.spawn>): void {
  // detached:true makes the child a process-group leader; npx-style wrappers
  // spawn grandchildren that must die with it (same pattern as hooks.ts).
  try { process.kill(-proc.pid, "SIGKILL"); } catch { try { proc.kill(); } catch {} }
}

export function killMcpServers(): void {
  for (const p of procs) killTree(p);
  procs.length = 0;
}

export async function connectMcpServer(name: string, sc: McpServerConfig, warn: (m: string) => void): Promise<ToolSpec[]> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([sc.command, ...(sc.args ?? [])], {
      stdin: "pipe", stdout: "pipe", stderr: "pipe",
      env: subprocessEnv(sc.env),
      detached: true,
    });
  } catch (err: any) {
    warn(`mcp: ${name}: spawn failed: ${err.message} — skipping`);
    return [];
  }
  procs.push(proc);

  const pending = new Map<number, Pending>();
  let nextId = 1;
  let dead = false;
  const send = (msg: any) => { proc.stdin.write(JSON.stringify(msg) + "\n"); };

  // Drain stderr so a chatty server cannot fill the pipe and deadlock; v1 discards it.
  void (async () => { try { for await (const _ of sseLines(proc.stderr)) {} } catch {} })();

  void (async () => {
    try {
      for await (const line of sseLines(proc.stdout)) {
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; } // garbage line: ignore
        if (msg.jsonrpc !== "2.0") continue; // JSON-shaped stdout logs must not hijack request routing
        if (msg.id !== undefined && msg.method) {
          // server→client request (sampling, roots…): unsupported in v1
          send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not supported" } });
        } else if (msg.id !== undefined && pending.has(msg.id)) {
          const p = pending.get(msg.id)!;
          clearTimeout(p.timer);
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? "server error"));
          else p.resolve(msg.result);
        }
        // notifications (no id) are ignored
      }
    } catch { /* stream broke: the finally below fails everything pending */ }
    finally {
      dead = true; // later calls fail fast instead of stalling on a 60s timeout
      for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error("server disconnected")); }
      pending.clear();
    }
  })();

  const request = (method: string, params: any): Promise<any> => new Promise((resolve, reject) => {
    if (dead) { reject(new Error("server disconnected")); return; }
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out after ${REQUEST_TIMEOUT_MS / 1000}s`)); }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    send({ jsonrpc: "2.0", id, method, params });
  });

  try {
    await request("initialize", { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "anvil", version: "0.1.0" } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    // shortcut: tools/list pagination (nextCursor) unhandled — most servers return one page; add the loop if one ever pages
    const { tools } = await request("tools/list", {});
    return (tools ?? []).map((t: any) => ({
      name: `mcp__${name}__${t.name}`,
      kind: "exec" as const, // the permission engine gates these like bash; allow-patterns can whitelist
      description: String(t.description ?? t.name),
      parameters: t.inputSchema ?? { type: "object", properties: {} },
      execute: async (args: any) => {
        const res = await request("tools/call", { name: t.name, arguments: args ?? {} });
        const text = (res?.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
        if (res?.isError) throw new ToolError(text || "tool error");
        return text || "(no output)";
      },
    }));
  } catch (err: any) {
    warn(`mcp: ${name}: ${err.message} — skipping`);
    const i = procs.indexOf(proc);
    if (i !== -1) procs.splice(i, 1);
    killTree(proc);
    return [];
  }
}

export async function connectMcpServers(servers: Record<string, McpServerConfig>, warn: (m: string) => void): Promise<ToolSpec[]> {
  // parallel: one hung server costs 60s total, not 60s each (each connect isolates its own failure)
  const groups = await Promise.all(
    Object.entries(servers).filter(([, sc]) => sc.enabled !== false).map(([name, sc]) => connectMcpServer(name, sc, warn)),
  );
  return groups.flat();
}