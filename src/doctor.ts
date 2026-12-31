// Diagnostics (`anvil doctor`) and release update check (`anvil upgrade`).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { loadConfig } from "./config";
import { resolveShell } from "./util";
import { sandboxAvailable } from "./sandbox";

const REPO = "santoshshelar27/anvil";

export async function runDoctor(cli: any, version: string): Promise<number> {
  const ok = (label: string, detail: string) => console.log(`  [ok]   ${label.padEnd(20)} ${detail}`);
  const warn = (label: string, detail: string) => console.log(`  [warn] ${label.padEnd(20)} ${detail}`);
  const fail = (label: string, detail: string) => console.log(`  [fail] ${label.padEnd(20)} ${detail}`);
  let failures = 0;

  console.log(`anvil doctor v${version}\n`);
  ok("runtime", `Bun ${Bun.version} on ${process.platform}/${process.arch}`);
  ok("shell", resolveShell());
  if (process.platform === "darwin") {
    if (sandboxAvailable()) ok("sandbox", "macOS sandbox-exec available");
    else warn("sandbox", "sandbox-exec not found");
  } else {
    warn("sandbox", "OS sandbox is macOS-only today (WSL2/Linux/Windows run unsandboxed)");
  }

  const globalCfg = path.join(homedir(), ".anvil", "config.toml");
  const projCfg = path.join(process.cwd(), ".anvil", "config.toml");
  if (existsSync(globalCfg)) ok("global config", globalCfg);
  else warn("global config", `not found (${globalCfg}) — using env vars`);
  if (existsSync(projCfg)) ok("project config", projCfg);

  const { config: cfg, warnings } = await loadConfig({
    kind: cli.kind,
    model: cli.model,
    base_url: cli.base_url,
    api_key: cli.api_key,
    mode: cli.mode,
    sandbox: cli.sandbox,
  });
  for (const w of warnings) warn("config warning", w);

  if (!cfg.provider.model) {
    fail("model", "not configured (set ANVIL_MODEL or provider.model in ~/.anvil/config.toml)");
    failures++;
    return 1;
  }
  ok("model", `${cfg.provider.kind} · ${cfg.provider.model}`);

  if (cfg.provider.kind === "openai") {
    let base = (cfg.provider.base_url || "https://api.openai.com/v1").replace(/\/$/, "");
    if (!base.endsWith("/v1")) base += "/v1";
    const headers: Record<string, string> = {};
    if (cfg.provider.api_key) headers["authorization"] = `Bearer ${cfg.provider.api_key}`;
    try {
      const res = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(5000) });
      if (res.ok) ok("endpoint", `${base}/models reachable (${res.status})`);
      else if (res.status === 401 || res.status === 403) {
        fail("endpoint", `auth rejected (${res.status}) — check api_key`);
        failures++;
      } else {
        warn("endpoint", `${base}/models returned HTTP ${res.status}`);
      }
    } catch (err: any) {
      fail("endpoint", `unreachable (${base}): ${err.message}`);
      failures++;
    }

    // Minimal tool-choice probe catches vLLM servers missing --enable-auto-tool-choice.
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          model: cfg.provider.model,
          max_tokens: 1,
          messages: [{ role: "user", content: "ping" }],
          tools: [{ type: "function", function: { name: "noop", description: "probe", parameters: { type: "object", properties: {} } } }],
        }),
      });
      if (res.ok) ok("tool calling", "server accepts OpenAI-format tools");
      else {
        const text = await res.text();
        if (/enable-auto-tool-choice|tool-call-parser/i.test(text)) {
          fail("tool calling", "vLLM missing --enable-auto-tool-choice --tool-call-parser hermes");
        } else {
          warn("tool calling", `probe returned HTTP ${res.status}`);
        }
        failures++;
      }
    } catch (err: any) {
      warn("tool calling", `probe skipped: ${err.message}`);
    }
  } else {
    ok("endpoint", cfg.provider.base_url || "https://api.anthropic.com");
  }

  console.log(`\n${failures === 0 ? "all checks passed." : `${failures} check(s) failed.`}`);
  return failures === 0 ? 0 : 1;
}

export async function runUpgrade(version: string): Promise<number> {
  console.log(`anvil v${version} — checking github.com/${REPO} releases…`);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": `anvil/${version}` },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      console.log("no published GitHub release yet. Upgrade from git:\n  git pull && bun run build");
      return 0;
    }
    if (!res.ok) {
      console.error(`release check failed: HTTP ${res.status}`);
      return 1;
    }
    const data: any = await res.json();
    const latest = String(data.tag_name ?? "").replace(/^v/, "");
    if (!latest) {
      console.log("could not determine latest release tag.");
      return 1;
    }
    if (latest === version) {
      console.log(`you are up to date (v${version}).`);
      return 0;
    }
    console.log(`\nnew version available: v${latest} (current: v${version})`);
    console.log(`release notes: ${data.html_url}`);
    if (process.platform === "win32") {
      console.log("upgrade (Windows):  scoop update anvil   or   git pull");
    } else if (process.platform === "darwin") {
      console.log("upgrade (macOS):    brew upgrade anvil   or   git pull && bun run build");
    } else {
      console.log("upgrade (Linux):    git pull && bun run build");
    }
    return 0;
  } catch (err: any) {
    console.error(`could not check for updates: ${err.message}`);
    return 1;
  }
}
