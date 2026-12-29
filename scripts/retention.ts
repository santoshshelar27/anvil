// Compaction retention probe — the P2 gate "compaction retention >= 90%"
// (rd-plan §399). Plants distinctive facts through a long transcript, runs the real
// compactHistory against a configured provider, and reports what fraction of the
// at-risk facts survive. Dev-only, outside src/ because the binary bundles only src/.
//   bun scripts/retention.ts [--model <id>] [--base-url <url>] [--rounds <n>]
import { tailStart, compactHistory } from "../src/compaction";
import { loadConfig } from "../src/config";
import type { ChatMessage } from "../src/types";

// Distinctive enough that a summary cannot reproduce one by accident.
const WORDS = [
  "kestrel", "zephyr", "cobalt", "dahlia", "ember", "ferret", "garnet", "harrier",
  "indigo", "junco", "kilner", "larkspur", "mallow", "nettle", "osprey", "petrel",
  "quokka", "rowan", "sorrel", "tamarisk",
];

// One distinct payload per fact. Near-identical sentences let a summarizer collapse
// them into "kestrel through sorrel", which preserves the information but names only
// the endpoints — token matching then scores a good summary as a loss.
const ACTIONS = [
  "deploy the edge cache", "migrate the billing tables", "rollback the search index",
  "rotate the signing keys", "backfill the events table", "shrink the media bucket",
  "reindex the product catalog", "drain the queue workers", "cap the retry budget",
  "split the tenant shard", "expire the session store", "pin the runtime image",
  "rebalance the read replicas", "vacuum the audit log", "retire the legacy webhook",
  "widen the rate limit", "rebuild the feature flags", "archive the export bucket",
  "renegotiate the CDN contract", "swap the metrics sink",
];

type Fact = { token: string; line: string };

// Two facts per round: one in a user turn, one in a tool result, so both roles are
// exercised. Returns where each fact landed so tail-resident facts can be excluded —
// those survive by construction and would inflate the number.
export function buildTranscript(facts: Fact[], rounds: number): { history: ChatMessage[]; placed: number[]; } {
  const history: ChatMessage[] = [];
  const placed: number[] = [];
  let fi = 0;
  for (let r = 0; r < rounds; r++) {
    const f = fi < facts.length ? facts[fi++] : null;
    history.push({ role: "user", content: f ? `${f.line} Please continue.` : `Round ${r}: continue with the plan.` });
    if (f) placed.push(history.length - 1);
    history.push({ role: "assistant", content: "working", tool_calls: [{ id: `c${history.length}`, name: "read", arguments: "{}" }] });
    const g = fi < facts.length ? facts[fi++] : null;
    history.push({ role: "tool", tool_call_id: `c${history.length - 1}`, name: "read", content: g ? g.line : "no new information" });
    if (g) placed.push(history.length - 1);
  }
  return { history, placed };
}

export const makeFacts = (): Fact[] =>
  WORDS.map((w, i) => ({
    token: `${w}-${1000 + i * 337}`,
    line: `Decision ${w}-${1000 + i * 337}: ${ACTIONS[i]}, owner ${w}.`,
  }));

async function main(): Promise<void> {
  const args = Bun.argv.slice(2);
  const get = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const rounds = Number(get("--rounds") ?? 12);
  const facts = makeFacts();
  const { history, placed } = buildTranscript(facts, rounds);
  const cut = tailStart(history);

  const { config: cfg } = await loadConfig({ model: get("--model"), base_url: get("--base-url") });
  if (!cfg.provider.model) {
    console.error("no model configured — set ANVIL_MODEL, or pass --model");
    process.exit(2);
  }
  console.log(`anvil retention — ${cfg.provider.model} · ${history.length} msgs · compaction drops the first ${cut}\n`);

  const out = await compactHistory({ provider: cfg.provider, history, signal: new AbortController().signal });
  if (!out) {
    console.log("compaction returned null — nothing to measure");
    process.exit(2);
  }
  // Case-insensitive: a summary that lists "Kestrel-1000" has retained the fact.
  // shortcut: substring match cannot tell a kept fact from one the summary denies, P3 injection corpus covers that.
  const survivor = out.map(m => String(m.content ?? "")).join("\n").toLowerCase();
  const atRisk = facts.filter((_, i) => placed[i] < cut);
  let kept = 0;
  for (const f of atRisk) {
    const ok = survivor.includes(f.token);
    if (ok) kept++;
    console.log(`  ${f.token.padEnd(18)} ${ok ? "kept" : "LOST"}`);
  }
  const pct = atRisk.length ? Math.round((kept / atRisk.length) * 100) : 100;
  console.log(`\n— ${kept}/${atRisk.length} at-risk facts retained (${pct}%); ${facts.length - atRisk.length} in the kept tail`);
  process.exit(pct >= 90 ? 0 : 1);
}

if (import.meta.main) main();