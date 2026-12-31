import path from "node:path";
import type { ChatMessage, Config, GatewayEvent, ToolCall, ToolSpec } from "./types";
import { streamChat, GatewayError } from "./gateway";
import { TOOLS, toolByName, validateArgs, TOOL_OUTPUT_CAP, ToolError } from "./tools";
import { escapesWorkspace, truncate, estimateCost } from "./util";
import { compactHistory, microCompactHistory } from "./compaction";
import { historyTokens } from "./ledger";
import { runHooks } from "./hooks";
import type { PermissionEngine } from "./permissions";
import type { Session } from "./session";
import type { Ui } from "./render";

export type AskResult = "once" | "always" | "deny";

export interface RunUi extends Ui {
  askPermission(preview: string, info: { tool: string; subject: string; signal: AbortSignal }): Promise<AskResult>;
}

export type RunResult = {
  status: "ok" | "interrupted" | "error" | "budget";
  // Which budget tripped, so the caller can say so instead of always blaming max_turns.
  why?: string;
  text: string;
  turns: number;
  tool_calls: number; // attempted tool calls, denied ones included — an honest count
  usage: { prompt_tokens: number; completion_tokens: number };
};

function patchPaths(patch: string): string[] {
  return [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: ([^\r\n]+)/gm)].map(m => m[1].trim());
}

function subjectFor(name: string, args: any): string {
  if (name === "bash") return String(args.command ?? "");
  if (name === "apply_patch") {
    const paths = patchPaths(String(args.patch ?? ""));
    return paths.slice(0, 3).join(", ") + (paths.length > 3 ? ` (+${paths.length - 3} more)` : "");
  }
  if (name === "write" || name === "edit" || name === "read" || name === "ls") return String(args.path ?? "");
  if (name === "glob" || name === "grep") return String(args.pattern ?? "");
  if (name === "task") return String(args.agent ?? ""); // so /allow task(code-reviewer) works
  return "";
}

function previewFor(name: string, args: any): string {
  if (name === "bash") return `$ ${String(args.command ?? "").slice(0, 200)}`;
  if (name === "write") {
    const lines = String(args.content ?? "").split("\n");
    return `write ${args.path} (${lines.length} lines)\n${lines.slice(0, 12).join("\n")}${lines.length > 12 ? "\n..." : ""}`;
  }
  if (name === "edit") {
    const oldLines = String(args.old_string ?? "").split("\n").slice(0, 6).map(l => `- ${l}`).join("\n");
    const newLines = String(args.new_string ?? "").split("\n").slice(0, 6).map(l => `+ ${l}`).join("\n");
    return `edit ${args.path}${args.replace_all ? " (all matches)" : ""}\n${oldLines}\n${newLines}`;
  }
  if (name === "apply_patch") {
    const dirs = String(args.patch ?? "").split("\n").filter(l => l.startsWith("***"));
    return `apply_patch\n${dirs.slice(0, 10).join("\n")}${dirs.length > 10 ? "\n..." : ""}`;
  }
  if (name === "task") return `task ${args.agent}: ${String(args.task ?? "").slice(0, 200)}`;
  return JSON.stringify(args).slice(0, 200);
}

function patternFor(name: string, subject: string): string {
  return subject ? `${name}(${subject})` : name;
}

function summarizeResult(name: string, content: string): string {
  if (name === "bash") {
    const m = content.match(/exit: ([^\n]*)/);
    if (m) return `exit: ${m[1].trim()}`;
  }
  const first = content.split("\n")[0] ?? "";
  return first.length > 70 ? first.slice(0, 70) + "…" : first;
}

// Assemble streamed GatewayEvents into one assistant message.
async function collectStream(
  events: AsyncGenerator<GatewayEvent>,
  ui: RunUi,
  usage: { prompt_tokens: number; completion_tokens: number }
): Promise<{ text: string; toolCalls: ToolCall[]; finish: string | null }> {
  let text = "";
  const byIndex = new Map<number, ToolCall>();
  let finish: string | null = null;
  for await (const ev of events) {
    if (ev.type === "text") {
      text += ev.text;
      ui.textDelta(ev.text);
    } else if (ev.type === "reasoning") {
      ui.reasoningDelta(ev.text);
    } else if (ev.type === "tool_call") {
      const tc = byIndex.get(ev.index) ?? { id: `call_${ev.index}`, name: "", arguments: "" };
      if (ev.id) tc.id = ev.id;
      if (ev.name) tc.name = ev.name;
      if (ev.args !== undefined) tc.arguments += ev.args;
      if (ev.partial_json !== undefined) tc.arguments += ev.partial_json; // Anthropic
      byIndex.set(ev.index, tc);
    } else if (ev.type === "usage") {
      if (ev.prompt_tokens !== undefined) usage.prompt_tokens = ev.prompt_tokens;
      if (ev.completion_tokens !== undefined) usage.completion_tokens = ev.completion_tokens;
    } else if (ev.type === "finish") {
      finish = ev.reason;
    }
  }
  ui.endStream();
  // Map preserves insertion order, which for OpenAI streams equals call order.
  return { text, toolCalls: [...byIndex.values()], finish };
}

export async function runTurn(opts: {
  cfg: Config;
  system: string;
  history: ChatMessage[];
  session: Session;
  engine: PermissionEngine;
  ui: RunUi;
  input: string;
  signal: AbortSignal;
  tools?: ToolSpec[]; // subagents: run with a restricted tool set (default: every registered tool)
}): Promise<RunResult> {
  const { cfg, system, history, session, engine, ui, input, signal, tools } = opts;
  const cwd = process.cwd();
  const readFiles = new Set<string>();
  const usage = { prompt_tokens: 0, completion_tokens: 0 };

  history.push({ role: "user", content: input });
  await session.append("user", { text: input });

  let warnedContext = false;
  let turns = 0;
  let toolCalls = 0;
  const startedAt = Date.now();

  for (;;) {
    turns++;
    if (turns > cfg.max_turns) return { status: "budget", why: "max_turns", text: "", turns, tool_calls: toolCalls, usage };
    if (cfg.max_wall_time_min && Date.now() - startedAt > cfg.max_wall_time_min * 60_000)
      return { status: "budget", why: "max_wall_time_min", text: "", turns, tool_calls: toolCalls, usage };
    // null when the provider has no prices, which is most of them — no budget to enforce.
    const spent = estimateCost(usage, cfg.provider);
    if (cfg.max_cost_usd && spent !== null && spent > cfg.max_cost_usd)
      return { status: "budget", why: "max_cost_usd", text: "", turns, tool_calls: toolCalls, usage };

    ui.status(`turn ${turns} · ${cfg.provider.model}`);
    let result: { text: string; toolCalls: ToolCall[]; finish: string | null };
    const tProvider = Date.now();
    try {
      result = await collectStream(streamChat(cfg.provider, system, history, tools ?? TOOLS, signal), ui, usage);
    } catch (err) {
      if (signal.aborted) return { status: "interrupted", text: "", turns, tool_calls: toolCalls, usage };
      const msg = err instanceof GatewayError ? err.message : String(err);
      ui.error(msg);
      await session.append("error", { message: msg });
      return { status: "error", text: "", turns, tool_calls: toolCalls, usage };
    } finally {
      // §6.9 span: provider latency, streaming included. Turn timing is derivable from
      // ts-stamped session events; these two choke points are not.
      if (cfg.telemetry) await session.append("span", { name: "provider", ms: Date.now() - tProvider });
    }

    if (result.finish === "length") ui.warn("model hit max output tokens mid-response");

    history.push({ role: "assistant", content: result.text, ...(result.toolCalls.length ? { tool_calls: result.toolCalls } : {}) });
    await session.append("assistant", { text: result.text, tool_calls: result.toolCalls });

    if (!result.toolCalls.length) return { status: "ok", text: result.text, turns, tool_calls: toolCalls, usage };

    // Read-only batches run in parallel; writes/execs run sequentially.
    const allRead = result.toolCalls.every(tc => toolByName.get(tc.name)?.kind === "read");

    const runOne = async (tc: ToolCall): Promise<ChatMessage> => {
      const tool = toolByName.get(tc.name);
      // A restricted run (subagent) enforces its declared set here, not only in the
      // advertised schema: the schema does not constrain what the model emits.
      if (!tool || (tools && !tools.includes(tool)))
        return { role: "tool", tool_call_id: tc.id, name: tc.name, content: `Error: tool "${tc.name}" is not available in this run` };
      let args: any;
      try {
        args = JSON.parse(tc.arguments || "{}");
      } catch {
        return { role: "tool", tool_call_id: tc.id, name: tc.name, content: `Error: invalid JSON arguments: ${tc.arguments.slice(0, 200)}` };
      }
      const argErr = validateArgs(tool.parameters, args);
      if (argErr) return { role: "tool", tool_call_id: tc.id, name: tc.name, content: `Error: ${argErr}` };

      await session.append("tool_call", { id: tc.id, name: tc.name, arguments: tc.arguments });

      // preToolUse hook: may deny (fail-closed) or replace args, before the permission check.
      const pre = await runHooks(cfg.hooks, "preToolUse", { tool_name: tc.name, args, cwd }, { matcher: tc.name, cwd, signal, warn: ui.warn });
      if (pre.deny) {
        const content = `Error: blocked by hook — ${pre.deny}`;
        await session.append("tool_result", { tool_call_id: tc.id, name: tc.name, content });
        return { role: "tool", tool_call_id: tc.id, name: tc.name, content };
      }
      if (pre.args) {
        const hookArgErr = validateArgs(tool.parameters, pre.args); // hooks are untrusted: re-validate
        if (hookArgErr) {
          const content = `Error: hook-provided args invalid: ${hookArgErr}`;
          await session.append("tool_result", { tool_call_id: tc.id, name: tc.name, content });
          return { role: "tool", tool_call_id: tc.id, name: tc.name, content };
        }
        await session.append("hook_modify", { tool_call_id: tc.id, name: tc.name, args: pre.args }); // audit trail: what actually ran
        args = pre.args;
      }

      const subject = subjectFor(tc.name, args);

      let verdict = engine.evaluate(tc.name, tool.kind, subject);
      // For apply_patch, evaluate every file path individually so deny rules cannot be
      // bypassed by putting a denied file after the 3rd entry in subjectFor().
      if (tc.name === "apply_patch") {
        const allPaths = patchPaths(String(args.patch ?? ""));
        if (allPaths.length > 3) {
          let worst = verdict;
          for (const fp of allPaths) {
            const v = engine.evaluate(tc.name, tool.kind, fp);
            if (v.action === "deny") { worst = v; break; }
            if (v.action === "ask" && worst.action === "allow") worst = v;
          }
          verdict = worst;
        }
      }
      // Ask before any read or ls outside the working directory.
      if ((tc.name === "read" || tc.name === "ls") && verdict.action === "allow") {
        const target = path.resolve(cwd, subject || ".");
        if (target !== cwd && escapesWorkspace(cwd, target)) {
          verdict = { action: "ask", reason: "read outside working directory" };
        }
      }
      if (verdict.action === "ask") {
        const answer = signal.aborted ? "deny" : await ui.askPermission(previewFor(tc.name, args), { tool: tc.name, subject, signal });
        verdict = answer === "deny" ? { action: "deny", reason: "user declined" } : { action: "allow", reason: `user chose "${answer}"` };
        if (answer === "always") engine.remember(patternFor(tc.name, subject));
      }
      await session.append("permission", { tool: tc.name, subject, verdict: verdict.action, reason: verdict.reason });

      if (verdict.action === "deny") {
        const content = `Error: permission denied — ${verdict.reason}`;
        await session.append("tool_result", { tool_call_id: tc.id, name: tc.name, content });
        return { role: "tool", tool_call_id: tc.id, name: tc.name, content };
      }

      if (!allRead) ui.toolBadge(tc.name, subject ? subject.slice(0, 80) : "");
      let content: string;
      const tTool = Date.now();
      try {
        content = truncate(await tool.execute(args, {
          cwd, signal, readFiles, sandbox: cfg.sandbox,
          // Same approval channel and log choke point as the verdict above; an escalation is
          // a permission decision, so it belongs in the transcript next to the others.
          escalate: async (reason: string) => {
            const ok = !signal.aborted && (await ui.askPermission(reason, { tool: "bash", subject: "run outside the OS sandbox", signal })) !== "deny";
            await session.append("sandbox_escalation", { reason, granted: ok });
            return ok;
          },
        }), TOOL_OUTPUT_CAP);
      } catch (err) {
        content = err instanceof ToolError ? `Error: ${err.message}` : `Error: ${String(err)}`;
      } finally {
        // §6.9 span: tool duration — in finally, because hangs and timeouts are exactly
        // what you want to measure.
        if (cfg.telemetry) await session.append("span", { name: `tool:${tc.name}`, ms: Date.now() - tTool });
      }
      if (allRead) ui.toolBadge(tc.name, subject ? subject.slice(0, 80) : "");
      ui.resultLine(summarizeResult(tc.name, content));
      await session.append("tool_result", { tool_call_id: tc.id, name: tc.name, content });
      await runHooks(cfg.hooks, "postToolUse", { tool_name: tc.name, args, result: content.slice(0, 4000), cwd }, { matcher: tc.name, cwd, signal, warn: ui.warn });
      return { role: "tool", tool_call_id: tc.id, name: tc.name, content };
    };

    let toolMsgs: ChatMessage[];
    if (allRead) {
      toolMsgs = await Promise.all(result.toolCalls.map(runOne));
    } else {
      toolMsgs = [];
      for (const tc of result.toolCalls) {
        if (signal.aborted) {
          toolMsgs.push({ role: "tool", tool_call_id: tc.id, name: tc.name, content: "Error: interrupted by user" });
          continue;
        }
        toolMsgs.push(await runOne(tc));
      }
    }

    for (const m of toolMsgs) history.push(m);
    toolCalls += result.toolCalls.length;

    // Auto-compaction (P2): when the context is nearly full, replace the old
    // history with a model-written summary, keeping a clean recent tail.
    const ctxWindow = cfg.provider.context_window;
    if (!signal.aborted && ctxWindow && usage.prompt_tokens >= 0.85 * ctxWindow) {
      // Micro-compaction first (plan §244): free eviction of stale tool output,
      // no model call. Skip full summarization this turn if it frees ≥30% of the
      // estimated history tokens — the denominator excludes system+tool schemas,
      // so this is optimistic; worst case is one extra turn at ≥85%, then the
      // second pass frees ~0 and full compaction runs on the trimmed history.
      const before = historyTokens(history);
      const freed = microCompactHistory(history);
      if (before > 0 && freed / before >= 0.3) {
        await session.append("micro_compaction", { est_tokens_freed: freed });
        ui.status(`context trimmed (~${freed} est. tokens of stale tool output freed)`);
      } else {
        ui.status("context nearly full — compacting…");
        // Internal summarization runs on the small model when configured (plan §6.2 routing).
        const next = await compactHistory({ provider: { ...cfg.provider, model: cfg.provider.small_model || cfg.provider.model }, history, signal });
        if (next) {
          history.length = 0;
          history.push(...next);
          // history is what a resume needs to skip the pre-compact transcript; messages
          // stays for logs a human reads.
          await session.append("compaction", { messages: next.length, history: next });
          ui.status(`context compacted (${next.length} messages kept)`);
          await runHooks(cfg.hooks, "onCompact", { messages_kept: next.length, cwd }, { cwd, signal, warn: ui.warn });
        } else if (!warnedContext) {
          warnedContext = true;
          ui.warn(`context at ${usage.prompt_tokens}/${ctxWindow} tokens — compaction failed; consider /clear`);
        }
      }
    }

    if (signal.aborted) return { status: "interrupted", text: "", turns, tool_calls: toolCalls, usage };
  }
}