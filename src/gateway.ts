import type { ChatMessage, GatewayEvent, ProviderConfig, ToolSpec } from "./types";
import { sleep } from "./util";

export class GatewayError extends Error {
  status?: number;
  retryable: boolean;
  constructor(message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
  }
}

export interface ToolSchema {
  name: string;
  description: string;
  parameters: unknown;
}

// --- SSE ---

export async function* sseLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).replace(/\r$/, "");
        buf = buf.slice(idx + 1);
        if (line) yield line;
      }
    }
    const tail = buf.replace(/\r$/, "");
    if (tail) yield tail;
  } finally {
    reader.cancel().catch(() => {});
  }
}

// --- stream parsers ---

export async function* parseOpenAIStream(lines: AsyncGenerator<string>): AsyncGenerator<GatewayEvent> {
  for await (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    if (data === "[DONE]") return;
    let j: any;
    try {
      j = JSON.parse(data);
    } catch {
      continue; // keep-alive / partial frame
    }
    if (j.error) throw new GatewayError(j.error.message || "provider error", { status: j.error.code });
    if (j.usage) yield { type: "usage", prompt_tokens: j.usage.prompt_tokens ?? 0, completion_tokens: j.usage.completion_tokens ?? 0 };
    const delta = j.choices?.[0]?.delta;
    const finish = j.choices?.[0]?.finish_reason;
    if (delta?.content) yield { type: "text", text: delta.content };
    const reasoning = delta?.reasoning_content ?? delta?.reasoning;
    if (reasoning) yield { type: "reasoning", text: reasoning };
    for (const tc of delta?.tool_calls ?? []) {
      yield {
        type: "tool_call",
        index: tc.index ?? 0,
        id: tc.id,
        name: tc.function?.name,
        args: tc.function?.arguments,
      };
    }
    if (finish) yield { type: "finish", reason: finish };
  }
}

export async function* parseAnthropicStream(lines: AsyncGenerator<string>): AsyncGenerator<GatewayEvent> {
  let event = "";
  for await (const line of lines) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
      continue;
    }
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data) continue;
    let j: any;
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    switch (event || j.type) {
      case "message_start":
        if (j.message?.usage) yield { type: "usage", prompt_tokens: j.message.usage.input_tokens ?? 0, completion_tokens: 0 };
        break;
      case "content_block_start":
        if (j.content_block?.type === "tool_use") {
          yield { type: "tool_call", index: j.index ?? 0, id: j.content_block.id, name: j.content_block.name, args: "" };
        }
        break;
      case "content_block_delta": {
        const d = j.delta;
        if (d?.type === "text_delta") yield { type: "text", text: d.text };
        else if (d?.type === "thinking_delta") yield { type: "reasoning", text: d.thinking };
        else if (d?.type === "input_json_delta") yield { type: "tool_call", index: j.index ?? 0, partial_json: d.partial_json };
        break;
      }
      case "message_delta":
        if (j.usage) yield { type: "usage", prompt_tokens: 0, completion_tokens: j.usage.output_tokens ?? 0 };
        if (j.delta?.stop_reason) yield { type: "finish", reason: j.delta.stop_reason };
        break;
      case "error":
        throw new GatewayError(j.error?.message || "provider error");
    }
  }
}

// --- request builders ---

export function openaiMessages(system: string, messages: ChatMessage[]): any[] {
  const out: any[] = [];
  if (system) out.push({ role: "system", content: system });
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      const msg: any = { role: "assistant", content: m.content || null };
      if (m.tool_calls?.length) {
        msg.tool_calls = m.tool_calls.map(tc => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.arguments },
        }));
      }
      out.push(msg);
    } else {
      out.push({ role: "tool", tool_call_id: m.tool_call_id, content: m.content });
    }
  }
  return out;
}

export function anthropicPayload(provider: ProviderConfig, system: string, messages: ChatMessage[], tools: ToolSchema[]): any {
  const msgs: any[] = [];
  // Anthropic requires tool_result blocks to live in user turns; group
  // consecutive tool messages into a single user message.
  let pending: any[] | null = null;
  const flush = () => {
    if (pending) {
      msgs.push({ role: "user", content: pending });
      pending = null;
    }
  };
  for (const m of messages) {
    if (m.role === "tool") {
      (pending ??= []).push({ type: "tool_result", tool_use_id: m.tool_call_id, content: m.content });
      continue;
    }
    flush();
    if (m.role === "assistant") {
      const blocks: any[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.tool_calls ?? []) {
        let input: unknown = {};
        try {
          input = JSON.parse(tc.arguments || "{}");
        } catch {
          /* leave {} — provider will reject, error surfaces to the model */
        }
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input });
      }
      msgs.push({ role: "assistant", content: blocks });
    } else {
      msgs.push({ role: "user", content: m.content });
    }
  }
  flush();

  const body: any = {
    model: provider.model,
    max_tokens: provider.max_output_tokens ?? 4096,
    messages: msgs,
    stream: true,
  };
  if (system) body.system = system;
  if (tools.length) {
    body.tools = tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }
  return body;
}

function endpoints(provider: ProviderConfig): { url: string; headers: Record<string, string>; body: any } {
  const kind = provider.kind;
  if (kind === "anthropic") {
    const base = (provider.base_url || "https://api.anthropic.com").replace(/\/$/, "");
    const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (provider.api_key) headers["x-api-key"] = provider.api_key;
    return { url, headers, body: null };
  }
  let base = provider.base_url || "https://api.openai.com/v1";
  base = base.replace(/\/$/, "");
  if (!base.endsWith("/v1")) base += "/v1";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (provider.api_key) headers["authorization"] = `Bearer ${provider.api_key}`;
  return { url: `${base}/chat/completions`, headers, body: null };
}

// --- streaming entry point ---

async function* once(
  provider: ProviderConfig,
  system: string,
  messages: ChatMessage[],
  tools: ToolSchema[],
  signal?: AbortSignal
): AsyncGenerator<GatewayEvent> {
  const ep = endpoints(provider);
  let body: any;
  if (provider.kind === "anthropic") {
    body = anthropicPayload(provider, system, messages, tools);
  } else {
    body = {
      model: provider.model,
      messages: openaiMessages(system, messages),
      stream: true,
      stream_options: { include_usage: true },
    };
    if (provider.reasoning_effort && provider.reasoning_effort !== "off") {
      body.reasoning_effort = provider.reasoning_effort;
    }
    if (tools.length) {
      body.tools = tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    }
  }

  let res: Response;
  try {
    res = await fetch(ep.url, {
      method: "POST",
      headers: ep.headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err: any) {
    if (signal?.aborted) throw err;
    throw new GatewayError(`network error: ${err.message}`, { retryable: true });
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new GatewayError(`HTTP ${res.status}: ${text.slice(0, 400)}`, {
      status: res.status,
      retryable: res.status >= 500 || res.status === 429,
    });
  }
  const lines = sseLines(res.body);
  yield* provider.kind === "anthropic" ? parseAnthropicStream(lines) : parseOpenAIStream(lines);
}

export async function* streamChat(
  provider: ProviderConfig,
  system: string,
  messages: ChatMessage[],
  tools: ToolSpec[],
  signal?: AbortSignal
): AsyncGenerator<GatewayEvent> {
  const schemas: ToolSchema[] = tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters }));
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      yield* once(provider, system, messages, schemas, signal);
      return;
    } catch (err) {
      const retryable = err instanceof GatewayError && err.retryable && !signal?.aborted;
      if (!retryable || attempt >= maxAttempts) throw err;
      await sleep(1000 * attempt);
    }
  }
}

// --- model probe ---

export async function probeModel(provider: ProviderConfig): Promise<{ model?: string; context_window?: number } | null> {
  let base = provider.base_url;
  if (!base) return null;
  base = base.replace(/\/$/, "");
  if (!base.endsWith("/v1")) base += "/v1";
  const headers: Record<string, string> = {};
  if (provider.kind === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (provider.api_key) headers["x-api-key"] = provider.api_key;
  } else if (provider.api_key) {
    headers["authorization"] = `Bearer ${provider.api_key}`;
  }
  try {
    const res = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const j: any = await res.json();
    const first = j.data?.[0] ?? j.models?.[0];
    if (!first) return null;
    return {
      model: first.id,
      context_window: first.max_model_len ?? first.context_length ?? first.max_context_length,
    };
  } catch {
    return null;
  }
}

// Startup only: config rarely sets context_window, and loop.ts gates auto-compaction
// on it, so compaction stays silently off unless the server is asked. No-op when set.
export async function applyContextWindow(provider: ProviderConfig): Promise<void> {
  if (provider.context_window) return;
  const probed = await probeModel(provider);
  if (probed?.context_window) provider.context_window = probed.context_window;
}