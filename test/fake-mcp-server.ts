// Minimal MCP stdio server for tests: newline-delimited JSON-RPC 2.0.
// Tools: echo (returns its text arg), boom (isError result). No network.
import { sseLines } from "../src/gateway";

const send = (msg: any) => process.stdout.write(JSON.stringify(msg) + "\n");

(async () => {
  // Bun's process.stdin has no Web getReader; Bun.stdin.stream() + sseLines is the house pattern.
  for await (const line of sseLines(Bun.stdin.stream())) {
    let msg: any;
    try { msg = JSON.parse(line); } catch { continue; } // garbage line: ignore
    handle(msg);
  }
})();

function handle(msg: any): void {
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-mcp", version: "0.0.0" } } });
  } else if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { tools: [
      { name: "echo", description: "echo the text back", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
      { name: "boom", description: "always fails", inputSchema: { type: "object", properties: {} } },
    ] } });
  } else if (msg.method === "tools/call") {
    const result = msg.params?.name === "boom"
      ? { content: [{ type: "text", text: "boom failed" }], isError: true }
      : { content: [{ type: "text", text: `echo: ${msg.params?.arguments?.text ?? ""}` }] };
    send({ jsonrpc: "2.0", id: msg.id, result });
  } else if (msg.id !== undefined) {
    // server→client requests (sampling, roots…) are unsupported in v1
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not supported" } });
  }
  // notifications carry no id and get no response
}