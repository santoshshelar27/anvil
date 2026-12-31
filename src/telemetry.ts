// §6.9: opt-in telemetry upload. Off by default (§14 decision 5); nothing leaves
// the machine unless telemetry is explicitly enabled AND an http(s) endpoint is
// configured (loadConfig validates the scheme). Payload is coarse counters only —
// no prompts, paths, ids, or model names.
// shortcut: plain fetch + JSON counters instead of the @opentelemetry SDK/OTLP — upgrade when a deps budget or a collector exists.
import type { Config } from "./types";

export type Counters = {
  turns: number;
  tool_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  wall_ms: number;
};

export async function uploadCounters(cfg: Config, c: Counters): Promise<void> {
  if (!cfg.telemetry || !cfg.telemetry_url) return; // off by default; no endpoint, no egress
  try {
    await fetch(cfg.telemetry_url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(c),
      signal: AbortSignal.timeout(5_000), // a dead endpoint must not hold a session open
    });
  } catch {
    /* telemetry never breaks a session */
  }
}