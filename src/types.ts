// Shared types for Anvil.

import type { SandboxMode } from "./sandbox";

export type ToolCall = { id: string; name: string; arguments: string };

export type ChatMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export type GatewayEvent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; index: number; id?: string; name?: string; args?: string; partial_json?: string }
  | { type: "usage"; prompt_tokens?: number; completion_tokens?: number }
  | { type: "finish"; reason: string };

export type ToolKind = "read" | "write" | "exec";

export type ToolCtx = {
  cwd: string;
  signal: AbortSignal;
  readFiles: Set<string>;
  // Asks the user to run something outside the OS sandbox, and logs the answer. Optional so
  // tests and subagents can call tools without an approval channel.
  escalate?: (reason: string) => Promise<boolean>;
  sandbox?: SandboxMode;
};

export type ToolSpec = {
  name: string;
  kind: ToolKind;
  description: string;
  parameters: Record<string, any>; // JSON Schema
  execute(args: any, ctx: ToolCtx): Promise<string>;
};

export type ProviderKind = "openai" | "anthropic";

export type ReasoningEffort = "off" | "low" | "medium" | "high";

export type ProviderConfig = {
  kind: ProviderKind;
  model: string;
  // Optional cheap model on the same provider, for internal calls (compaction summaries).
  small_model?: string;
  base_url?: string;
  api_key?: string;
  context_window?: number;
  max_output_tokens?: number;
  reasoning_effort?: ReasoningEffort;
  // USD per 1M tokens — enables cost estimates in the headless footer and /stats.
  input_price?: number;
  output_price?: number;
};

export type PermissionMode = "default" | "accept-edits" | "plan" | "full-auto";

export type HookEvent = "preToolUse" | "postToolUse" | "onCompact" | "sessionStart" | "sessionEnd";

export type HookConfig = {
  event: HookEvent;
  matcher?: string; // tool name (tool events only); omit = all tools
  command: string; // shell command; JSON payload on stdin, control via exit code/stdout
  timeout?: number; // ms; default 10000
};

export type McpServerConfig = {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
};

export type Config = {
  provider: ProviderConfig;
  mode: PermissionMode;
  allow: string[]; // patterns like "bash(git *)"
  deny: string[];
  max_turns: number;
  // Absent means unbounded — an imposed budget nobody asked for is worse than none.
  max_wall_time_min?: number;
  max_cost_usd?: number;
  hooks: HookConfig[];
  mcpServers: Record<string, McpServerConfig>;
  // Off by default: the OS sandbox is macOS-only, so it cannot be the default without
  // silently changing behaviour on every other platform.
  sandbox: SandboxMode;
  // §6.9: telemetry is off by default. Upload requires an explicit enable and a
  // validated http(s) endpoint; the payload is coarse counters only.
  telemetry: boolean;
  telemetry_url: string;
};