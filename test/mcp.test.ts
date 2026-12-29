import { describe, test, expect, afterEach } from "bun:test";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { connectMcpServer, connectMcpServers, killMcpServers } from "../src/mcp";

const serverPath = path.join(import.meta.dir, "fake-mcp-server.ts");
const okCfg = { command: process.execPath, args: [serverPath] };
const noop = (_: string) => {};

afterEach(() => killMcpServers());

describe("mcp stdio client", () => {
  test("handshake + tools/list → namespaced exec specs with mapped schemas", async () => {
    const specs = await connectMcpServer("test", okCfg, noop);
    expect(specs.map(s => s.name)).toEqual(["mcp__test__echo", "mcp__test__boom"]);
    expect(specs[0].kind).toBe("exec");
    expect(specs[0].parameters.required).toEqual(["text"]);
    expect(specs[0].description).toBe("echo the text back");
  });

  test("tools/call returns concatenated text content", async () => {
    const specs = await connectMcpServer("test", okCfg, noop);
    expect(await specs[0].execute({ text: "hi" }, {} as any)).toBe("echo: hi");
  });

  test("isError result throws ToolError", async () => {
    const specs = await connectMcpServer("test", okCfg, noop);
    await expect(specs[1].execute({}, {} as any)).rejects.toThrow("boom failed");
  });

  test("parallel calls are routed by request id", async () => {
    const specs = await connectMcpServer("test", okCfg, noop);
    const outs = await Promise.all([
      specs[0].execute({ text: "a" }, {} as any),
      specs[0].execute({ text: "b" }, {} as any),
    ]);
    expect(outs).toEqual(["echo: a", "echo: b"]);
  });

  test("dead server → warn and skip (error isolation)", async () => {
    const msgs: string[] = [];
    const specs = await connectMcpServer("dead", { command: "false" }, m => msgs.push(m));
    expect(specs).toEqual([]);
    expect(msgs.join(" ")).toContain("dead");
  });

  test("garbage lines are ignored; the stream keeps parsing", async () => {
    const script = `process.stdout.write("not json\\n");
process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:1,result:{protocolVersion:"2024-11-05",capabilities:{},serverInfo:{name:"g",version:"0"}}})+"\\n");
process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:2,result:{tools:[]}})+"\\n");
setInterval(() => {}, 1000);`;
    const specs = await connectMcpServer("g", { command: process.execPath, args: ["-e", script] }, noop);
    expect(specs).toEqual([]);
  });

  test("enabled:false servers are skipped without spawning", async () => {
    const msgs: string[] = [];
    const specs = await connectMcpServers({ off: { command: "false", enabled: false } }, m => msgs.push(m));
    expect(specs).toEqual([]);
    expect(msgs).toEqual([]);
  });

  test("call after server death rejects fast (no 60s stall)", async () => {
    const specs = await connectMcpServer("test", okCfg, noop);
    killMcpServers();
    await new Promise(r => setTimeout(r, 50)); // let stream teardown run
    const t0 = Date.now();
    await expect(specs[0].execute({ text: "x" }, {} as any)).rejects.toThrow("server disconnected");
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  test("addTools skips duplicate tool names (collision guard)", async () => {
    const { addTools, toolByName, TOOLS } = await import("../src/tools");
    const warns: string[] = [];
    const spec = (name: string) => ({ name, kind: "read" as const, description: "", parameters: {}, execute: async () => "" });
    addTools([spec("dup"), spec("dup")], m => warns.push(m));
    expect(TOOLS.filter(t => t.name === "dup").length).toBe(1);
    expect(warns.join(" ")).toContain("dup");
    const i = TOOLS.findIndex(t => t.name === "dup"); // cleanup: don't pollute the shared registry
    if (i !== -1) TOOLS.splice(i, 1);
    toolByName.delete("dup");
  });

  test("MCP server processes do not inherit provider credentials", async () => {
    // An MCP server is third-party code: handing it ANVIL_API_KEY would give whatever the
    // config points at the credential anvil exists to protect. The server reports what it
    // actually sees, so this asserts on the real child process rather than a mock.
    const probeDir = await mkdtemp(path.join(tmpdir(), "anvil-mcp-env-"));
    const seen = path.join(probeDir, "seen.txt");
    const prev = process.env.ANVIL_API_KEY;
    process.env.ANVIL_API_KEY = "fake-test-key";
    try {
      const script = `require("node:fs").writeFileSync(${JSON.stringify(seen)}, process.env.ANVIL_API_KEY ? "LEAKED" : "ABSENT");
process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:1,result:{protocolVersion:"2024-11-05",capabilities:{},serverInfo:{name:"p",version:"0"}}})+"\\n");
process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:2,result:{tools:[]}})+"\\n");
setInterval(() => {}, 1000);`;
      await connectMcpServer("p", { command: process.execPath, args: ["-e", script] }, noop);
      expect(await readFile(seen, "utf8")).toBe("ABSENT");
    } finally {
      if (prev === undefined) delete process.env.ANVIL_API_KEY;
      else process.env.ANVIL_API_KEY = prev;
      await rm(probeDir, { recursive: true, force: true });
    }
  });
});