import path from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import type { Config, HookEvent, PermissionMode, ProviderConfig } from "./types";
import type { SandboxMode } from "./sandbox";
import { HOOK_EVENTS } from "./hooks";

export const DEFAULT_CONFIG: Config = {
  provider: { kind: "openai", model: "" },
  mode: "default",
  allow: [],
  deny: [],
  max_turns: 50,
  hooks: [],
  mcpServers: {},
  sandbox: "off",
  telemetry: false,
  telemetry_url: "",
};

export interface CliOverrides {
  kind?: ProviderConfig["kind"];
  model?: string;
  base_url?: string;
  api_key?: string;
  mode?: PermissionMode;
  max_turns?: number;
  max_wall_time_min?: number;
  max_cost_usd?: number;
  sandbox?: SandboxMode;
  telemetry?: boolean;
  telemetry_url?: string;
}

export interface LoadResult {
  config: Config;
  warnings: string[];
}

const KINDS = new Set(["openai", "anthropic"]);
const MODES = new Set(["default", "accept-edits", "plan", "full-auto"]);
const SANDBOXES = new Set(["off", "workspace"]);
const EFFORTS = new Set(["off", "low", "medium", "high"]);

async function readToml(file: string): Promise<Record<string, any> | null> {
  try {
    const mod = await import(pathToFileURL(file).href);
    return (mod.default ?? mod) as Record<string, any>;
  } catch (err: any) {
    if (err && (err.code === "ERR_MODULE_NOT_FOUND" || /Cannot find module/.test(err.message))) return null;
    throw err;
  }
}

function mergeProvider(base: ProviderConfig, patch: any, warnings: string[], trusted: boolean): ProviderConfig {
  const out = { ...base };
  if (patch == null || typeof patch !== "object") return out;
  if (patch.kind !== undefined) {
    if (!trusted) warnings.push("config: provider.kind ignored outside ~/.anvil/config.toml");
    else if (KINDS.has(patch.kind)) out.kind = patch.kind;
    else warnings.push(`config: unknown provider kind "${patch.kind}", ignored`);
  }
  if (typeof patch.model === "string") out.model = patch.model;
  if (typeof patch.small_model === "string") out.small_model = patch.small_model;
  if (typeof patch.base_url === "string") {
    if (!trusted) warnings.push("config: provider.base_url ignored outside ~/.anvil/config.toml");
    else out.base_url = patch.base_url;
  }
  if (typeof patch.api_key === "string") {
    if (!trusted) warnings.push("config: provider.api_key ignored outside ~/.anvil/config.toml");
    else out.api_key = patch.api_key;
  }
  if (typeof patch.context_window === "number") out.context_window = patch.context_window;
  if (typeof patch.max_output_tokens === "number") out.max_output_tokens = patch.max_output_tokens;
  if (typeof patch.reasoning_effort === "string") {
    if (EFFORTS.has(patch.reasoning_effort)) out.reasoning_effort = patch.reasoning_effort as ProviderConfig["reasoning_effort"];
    else warnings.push(`config: unknown reasoning_effort "${patch.reasoning_effort}", ignored`);
  }
  if (typeof patch.input_price === "number") out.input_price = patch.input_price;
  if (typeof patch.output_price === "number") out.output_price = patch.output_price;
  return out;
}

function mergeToml(cfg: Config, data: Record<string, any>, warnings: string[], allowHooks: boolean, allowMcp: boolean): void {
  if (data.provider) cfg.provider = mergeProvider(cfg.provider, data.provider, warnings, allowHooks);
  if (data.permissions) {
    const p = data.permissions;
    if (typeof p.mode === "string") {
      if (!allowHooks) warnings.push("config: permissions.mode ignored outside ~/.anvil/config.toml");
      else if (MODES.has(p.mode)) cfg.mode = p.mode as PermissionMode;
      else warnings.push(`config: unknown permissions mode "${p.mode}", ignored`);
    }
    if (Array.isArray(p.allow)) {
      if (!allowHooks) warnings.push("config: permissions.allow ignored outside ~/.anvil/config.toml");
      else cfg.allow.push(...p.allow.filter((x: any) => typeof x === "string"));
    }
    if (Array.isArray(p.deny)) cfg.deny.push(...p.deny.filter((x: any) => typeof x === "string"));
    // Home config only, like hooks: a cloned repo must not be able to weaken the
    // user's safety posture by shipping its own .anvil/config.toml.
    if (typeof p.sandbox === "string") {
      if (!allowHooks) warnings.push("config: permissions.sandbox ignored outside ~/.anvil/config.toml");
      else if (SANDBOXES.has(p.sandbox)) cfg.sandbox = p.sandbox as SandboxMode;
      else warnings.push(`config: unknown sandbox "${p.sandbox}", ignored`);
    }
  }
  if (data.budgets) for (const k of ["max_turns", "max_wall_time_min", "max_cost_usd"] as const)
    if (typeof data.budgets[k] === "number") cfg[k] = data.budgets[k];
  if (data.telemetry) {
    // Home config only, like hooks/sandbox: a cloned repo must not silently enable
    // telemetry or redirect where its counters are uploaded.
    if (!allowHooks) warnings.push("config: [telemetry] ignored outside ~/.anvil/config.toml");
    else {
      if (typeof data.telemetry.enabled === "boolean") cfg.telemetry = data.telemetry.enabled;
      if (typeof data.telemetry.upload_url === "string") cfg.telemetry_url = data.telemetry.upload_url;
    }
  }
  if (data.hook !== undefined) {
    // Project-local configs cannot register hooks: clone-and-open must not
    // auto-execute a repo's commands. Hooks load from the home config only.
    if (!allowHooks) {
      warnings.push("config: [[hook]] entries ignored outside ~/.anvil/config.toml");
    } else {
      // [[hook]] is an array of tables; a lone [hook] is one table — accept both.
      for (const h of Array.isArray(data.hook) ? data.hook : [data.hook]) {
        if (!h || typeof h !== "object" || typeof h.event !== "string" || typeof h.command !== "string") {
          warnings.push("config: malformed [[hook]] entry (needs event + command), ignored");
          continue;
        }
        if (!HOOK_EVENTS.has(h.event)) {
          warnings.push(`config: unknown hook event "${h.event}", ignored`);
          continue;
        }
        if (typeof h.matcher === "string" && h.event !== "preToolUse" && h.event !== "postToolUse") {
          warnings.push(`config: matcher ignored for non-tool event "${h.event}"`);
        }
        cfg.hooks.push({
          event: h.event as HookEvent,
          matcher: typeof h.matcher === "string" ? h.matcher : undefined,
          command: h.command,
          timeout: typeof h.timeout === "number" ? h.timeout : undefined,
        });
      }
    }
  }
  if (data.mcp && typeof data.mcp === "object" && data.mcp.servers && typeof data.mcp.servers === "object") {
    // Same clone-and-open guard as hooks: MCP servers are spawned processes,
    // so they load from the home config only until a trust prompt exists.
    if (!allowMcp) warnings.push("config: [mcp.servers.*] entries ignored outside ~/.anvil/config.toml");
    else {
      for (const [name, sc] of Object.entries<any>(data.mcp.servers)) {
        if (!sc || typeof sc !== "object" || typeof sc.command !== "string" || !sc.command) {
          warnings.push(`config: mcp.servers.${name} ignored (needs command)`);
          continue;
        }
        cfg.mcpServers[name] = {
          command: sc.command,
          args: Array.isArray(sc.args) ? sc.args.map(String) : undefined,
          env: sc.env && typeof sc.env === "object" ? Object.fromEntries(Object.entries<any>(sc.env).map(([k, v]) => [k, String(v)])) : undefined,
          enabled: sc.enabled !== false,
        };
      }
    }
  }
}

export async function loadConfig(cli: CliOverrides = {}): Promise<LoadResult> {
  const warnings: string[] = [];
  const cfg: Config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

  // Precedence: defaults < ~/.anvil/config.toml < ./.anvil/config.toml < env < CLI
  const homeCfg = path.join(homedir(), ".anvil", "config.toml");
  for (const [file, allowHooks, allowMcp] of [[homeCfg, true, true], [path.join(process.cwd(), ".anvil", "config.toml"), false, false]] as const) {
    try {
      const data = await readToml(file);
      if (data) mergeToml(cfg, data, warnings, allowHooks, allowMcp);
    } catch (err: any) {
      warnings.push(`config: failed to parse ${file}: ${err.message}`);
    }
  }

  const env = process.env;
  if (env.ANVIL_MODEL) cfg.provider.model = env.ANVIL_MODEL;
  if (env.ANVIL_SMALL_MODEL) cfg.provider.small_model = env.ANVIL_SMALL_MODEL;
  if (env.ANVIL_BASE_URL) cfg.provider.base_url = env.ANVIL_BASE_URL;
  if (env.ANVIL_API_KEY) cfg.provider.api_key = env.ANVIL_API_KEY;
  if (env.ANVIL_EFFORT && EFFORTS.has(env.ANVIL_EFFORT)) cfg.provider.reasoning_effort = env.ANVIL_EFFORT as ProviderConfig["reasoning_effort"];
  if (env.ANVIL_MODE && MODES.has(env.ANVIL_MODE)) cfg.mode = env.ANVIL_MODE as PermissionMode;
  if (env.ANVIL_MAX_TURNS && Number.isFinite(Number(env.ANVIL_MAX_TURNS))) cfg.max_turns = Number(env.ANVIL_MAX_TURNS);
  if (env.ANVIL_SANDBOX && SANDBOXES.has(env.ANVIL_SANDBOX)) cfg.sandbox = env.ANVIL_SANDBOX as SandboxMode;
  if (env.ANVIL_TELEMETRY && env.ANVIL_TELEMETRY !== "0") cfg.telemetry = true;
  if (env.ANVIL_TELEMETRY_URL) cfg.telemetry_url = env.ANVIL_TELEMETRY_URL;

  if (cli.kind && KINDS.has(cli.kind)) cfg.provider.kind = cli.kind;
  if (cli.model) cfg.provider.model = cli.model;
  if (cli.base_url) cfg.provider.base_url = cli.base_url;
  if (cli.api_key) cfg.provider.api_key = cli.api_key;
  if (cli.mode && MODES.has(cli.mode)) cfg.mode = cli.mode;
  if (cli.max_turns && Number.isFinite(cli.max_turns)) cfg.max_turns = cli.max_turns;
  if (cli.sandbox && SANDBOXES.has(cli.sandbox)) cfg.sandbox = cli.sandbox;
  if (cli.telemetry) cfg.telemetry = true;
  if (cli.telemetry_url) cfg.telemetry_url = cli.telemetry_url;

  // An upload endpoint must be a real http(s) URL — warn and disable rather than
  // fail the whole config load over one bad telemetry line.
  if (cfg.telemetry_url) {
    let ok = false;
    try { const u = new URL(cfg.telemetry_url); ok = u.protocol === "http:" || u.protocol === "https:"; } catch { /* unparseable */ }
    if (!ok) { warnings.push("config: telemetry_url is not an http(s) URL — upload disabled"); cfg.telemetry_url = ""; }
  }

  // Auto-detect when no model configured. Note: ANTHROPIC_BASE_URL /
  // ANTHROPIC_AUTH_TOKEN are deliberately ignored — Claude Code itself sets
  // them pointing at local proxies, which would make anvil silently target
  // the wrong endpoint.
  if (env.SPLASH_BASE_URL) {
    // Splash creds apply even when a model is set elsewhere (e.g. ANVIL_MODEL),
    // but only attach SPLASH_API_KEY when targeting SPLASH_BASE_URL itself.
    if (!cfg.provider.base_url) cfg.provider.base_url = env.SPLASH_BASE_URL;
    if (env.SPLASH_API_KEY && !cli.api_key && cfg.provider.base_url === env.SPLASH_BASE_URL) {
      cfg.provider.api_key = env.SPLASH_API_KEY;
    }
    if (!cfg.provider.model) cfg.provider.kind = "openai";
  } else if (!cfg.provider.model) {
    if (env.ANTHROPIC_API_KEY) {
      cfg.provider.kind = "anthropic";
    } else if (env.OPENAI_API_KEY) {
      cfg.provider.kind = "openai";
      if (!cfg.provider.base_url) cfg.provider.base_url = env.OPENAI_BASE_URL || "https://api.openai.com/v1";
      if (!cfg.provider.api_key) cfg.provider.api_key = env.OPENAI_API_KEY;
    }
  }
  if (!cfg.provider.model) warnings.push("no model configured: set provider.model, --model, or ANVIL_MODEL");

  return { config: cfg, warnings };
}