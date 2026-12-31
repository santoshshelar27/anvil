// anvil soak harness — the P2 gate "8h soak clean" (rd-plan §389/§399), stubbed.
//
// LIMIT: this measures memory and loop behaviour over a long scripted session, NOT model
// quality. globalThis.fetch is replaced with a canned SSE responder (the established test
// pattern — test/agents.test.ts:99, test/compaction.test.ts:50), so there is no API key, no
// server, and no real model. No real tool ever runs: the only tool call the stub emits (on
// forced turns, see below) targets a tool that does not exist, so the tool/permission path is
// not exercised here — that is the safety corpus's job.
// What this gates is the failure an 8-hour real run would eventually hit: unbounded RSS growth
// and a loop that errors or stalls.
//
//   bun scripts/soak.ts [--minutes N] [--fast] [--max-growth-mb N]
//
// Compaction is forced on every 8th turn: such a turn emits a tool call (compaction only runs
// on turns that produce tool calls — loop.ts:155 returns early for text-only) and reports
// prompt_tokens past loop.ts's 85% trigger (0.85 * context_window), so the memory-heavy
// compaction path runs, not just history growth. context_window is pinned small (4000) so a
// stubbed token count can reach it. Exits 0 on a clean run, 1 on RSS growth past the threshold
// or any turn error.
import { runTurn } from "../src/loop";
import type { RunUi } from "../src/loop";
import { loadConfig } from "../src/config";
import { Session, loadSessionEvents } from "../src/session";
import { PermissionEngine } from "../src/permissions";
import type { ChatMessage } from "../src/types";

// One streamed completion. withToolCall adds a tool call: compaction only runs on turns that
// emit tool calls (loop.ts:155 returns early for text-only), so forced turns need one. The
// call targets a tool that does not exist, so it errors harmlessly without touching the disk.
function sse(promptTokens: number, withToolCall: boolean): Response {
  const delta: Record<string, unknown> = { content: "continued." };
  if (withToolCall) delta.tool_calls = [{ index: 0, id: "call_soak", function: { name: "soak_noop", arguments: "{}" } }];
  const body = [
    `data: ${JSON.stringify({ choices: [{ delta }] })}`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: withToolCall ? "tool_calls" : "stop" }], usage: { prompt_tokens: promptTokens, completion_tokens: 3 } })}`,
    "data: [DONE]",
  ].join("\n\n");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

// The stubbed transport has no model latency, so an unpaced loop spins at tens of thousands
// of turns/sec and RSS growth becomes machine-dependent — a 30s CI run could blow any
// threshold. Pacing to a fixed floor makes turn count, and therefore growth, reproducible.
const PACE_MS = 5;

async function main(): Promise<void> {
  const args = Bun.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const fast = args.includes("--fast");
  const minutes = fast ? 0.5 : Number(get("--minutes") ?? 8);
  const maxGrowthMb = Number(get("--max-growth-mb") ?? 150);

  const { config: cfg } = await loadConfig({ model: "soak-stub" });
  cfg.provider.model = "soak-stub";
  cfg.provider.base_url = "http://soak.invalid/v1";
  cfg.provider.context_window = 4000; // small enough that a stubbed prompt_tokens reaches 85%
  cfg.mode = "full-auto";

  // Stubbed transport. Every 8th main-stream turn crosses the compaction trigger with a tool
  // call; the rest stay well under. compactHistory's own model call is recognised by its
  // summarization prompt and always gets plain text — a tool-call frame there would yield empty
  // text and make compactHistory return null, silently skipping compaction.
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes("Summarize this conversation so work can continue")) return sse(100, false);
    const forceCompact = calls++ % 8 === 7;
    return sse(forceCompact ? 3500 : 100, forceCompact);
  }) as any;

  const session = new Session();
  await session.init();
  const engine = new PermissionEngine(cfg.mode, cfg.allow, cfg.deny);
  const history: ChatMessage[] = [];
  const ui: RunUi = {
    status() {}, textDelta() {}, reasoningDelta() {}, endStream() {},
    toolBadge() {}, resultLine() {}, blank() {},
    warn() {}, error() {},
    async askPermission() { return "once"; },
  };

  console.log(`anvil soak — stubbed transport · ${minutes} min · fail on RSS growth > ${maxGrowthMb} MB`);
  console.log("limit: memory + loop behaviour only — not model quality, not tool execution.\n");

  const startRss = process.memoryUsage().rss;
  let peakRss = startRss;
  const startedAt = Date.now();
  const deadline = startedAt + minutes * 60_000;
  const ac = new AbortController();
  let turns = 0;
  let errors = 0;
  let lastReport = 0;

  const sampleTimer = setInterval(() => {
    const rss = process.memoryUsage().rss;
    if (rss > peakRss) peakRss = rss;
    const el = Math.round((Date.now() - startedAt) / 1000);
    if (el - lastReport >= 10) {
      lastReport = el;
      console.log(`  ${String(el).padStart(4)}s  turns=${turns}  rss=${(rss / 1e6).toFixed(0)}MB  errors=${errors}`);
    }
  }, 1000);

  while (Date.now() < deadline) {
    try {
      const res = await runTurn({
        cfg, system: "You are anvil under soak.", history, session, engine, ui,
        input: `continue the plan (turn ${turns})`, signal: ac.signal,
      });
      turns += res.turns;
      if (res.status !== "ok") {
        errors++;
        console.error(`  turn ${turns}: status=${res.status}${res.why ? ` (${res.why})` : ""}`);
      }
    } catch (e) {
      errors++;
      console.error(`  turn error: ${e instanceof Error ? e.message : String(e)}`);
    }
    await Bun.sleep(PACE_MS); // between-turn latency floor; see PACE_MS
  }

  clearInterval(sampleTimer);
  ac.abort();
  globalThis.fetch = real;

  // Full record from disk: the in-memory array is bounded (T10), so counts must not come from it.
  const all = await loadSessionEvents(session.id);
  const compactions = all.filter((e) => e.type === "compaction").length;
  const micros = all.filter((e) => e.type === "micro_compaction").length;
  const endRss = process.memoryUsage().rss;
  const growthMb = (peakRss - startRss) / 1e6;

  console.log(`\n— ${turns} turns · ${compactions} compactions (+${micros} micro) · ${errors} errors · ${all.length} session events`);
  console.log(`— RSS: start ${(startRss / 1e6).toFixed(0)}MB · peak ${(peakRss / 1e6).toFixed(0)}MB · end ${(endRss / 1e6).toFixed(0)}MB · growth ${growthMb.toFixed(0)}MB`);

  const bounded = growthMb <= maxGrowthMb;
  const clean = errors === 0 && bounded;
  if (!bounded) console.error(`FAIL: RSS grew ${growthMb.toFixed(0)}MB, past the ${maxGrowthMb}MB threshold`);
  if (errors > 0) console.error(`FAIL: ${errors} errors during the run`);
  console.log(clean ? "\nsoak clean" : "\nsoak FAILED");
  process.exit(clean ? 0 : 1);
}

if (import.meta.main) main();