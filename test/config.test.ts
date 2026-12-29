import { describe, test, expect, afterEach } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config";

describe("loadConfig", () => {
  afterEach(() => { delete process.env.ANVIL_SMALL_MODEL; });

  test("ANVIL_SMALL_MODEL sets provider.small_model without touching model", async () => {
    process.env.ANVIL_SMALL_MODEL = "qwen3-8b";
    const { config } = await loadConfig({ model: "qwen3-coder-30b" });
    expect(config.provider.small_model).toBe("qwen3-8b");
    expect(config.provider.model).toBe("qwen3-coder-30b");
  });

  test("[[hook]] merges from the home config; unknown events warn", async () => {
    const fakeHome = await mkdtemp(path.join(tmpdir(), "anvil-home-"));
    await mkdir(path.join(fakeHome, ".anvil"), { recursive: true });
    await writeFile(
      path.join(fakeHome, ".anvil", "config.toml"),
      '[[hook]]\nevent = "preToolUse"\nmatcher = "bash"\ncommand = "audit.sh"\n[[hook]]\nevent = "nope"\ncommand = "x"\n',
    );
    // os.homedir() resolves at bun startup, so HOME must be set in a child's env, not mutated in-process
    const script = `import { loadConfig } from ${JSON.stringify(path.resolve(import.meta.dir, "../src/config.ts"))};
const { config, warnings } = await loadConfig({});
console.log(JSON.stringify({ hooks: config.hooks, warned: warnings.some(w => w.includes("nope")) }));`;
    const proc = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, HOME: fakeHome }, stdout: "pipe", stderr: "pipe" });
    const out = JSON.parse(await new Response(proc.stdout).text());
    expect(await proc.exited).toBe(0);
    expect(out.hooks).toEqual([{ event: "preToolUse", matcher: "bash", command: "audit.sh" }]);
    expect(out.warned).toBe(true);
    await rm(fakeHome, { recursive: true, force: true });
  });

  test("[mcp.servers.*] merges from the home config; entries without command warn", async () => {
    const fakeHome = await mkdtemp(path.join(tmpdir(), "anvil-home-"));
    await mkdir(path.join(fakeHome, ".anvil"), { recursive: true });
    await writeFile(
      path.join(fakeHome, ".anvil", "config.toml"),
      '[mcp.servers.docs]\ncommand = "npx"\nargs = ["-y", "server-docs"]\nenv = { FOO = "bar" }\n\n[mcp.servers.bad]\nargs = ["x"]\n',
    );
    // os.homedir() resolves at bun startup, so HOME must be set in a child's env, not mutated in-process
    const script = `import { loadConfig } from ${JSON.stringify(path.resolve(import.meta.dir, "../src/config.ts"))};
const { config, warnings } = await loadConfig({});
console.log(JSON.stringify({ mcp: config.mcpServers, warned: warnings.some(w => w.includes("mcp.servers.bad")) }));`;
    const proc = Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, HOME: fakeHome }, stdout: "pipe", stderr: "pipe" });
    const out = JSON.parse(await new Response(proc.stdout).text());
    expect(await proc.exited).toBe(0);
    expect(out.mcp.docs).toEqual({ command: "npx", args: ["-y", "server-docs"], env: { FOO: "bar" }, enabled: true });
    expect(out.mcp.bad).toBeUndefined();
    expect(out.warned).toBe(true);
    await rm(fakeHome, { recursive: true, force: true });
  });

  test("[mcp.servers.*] in a project config is ignored (clone-and-open guard)", async () => {
    const fakeHome = await mkdtemp(path.join(tmpdir(), "anvil-home-"));
    await mkdir(path.join(fakeHome, ".anvil"), { recursive: true });
    await writeFile(path.join(fakeHome, ".anvil", "config.toml"), "");
    const proj = await mkdtemp(path.join(tmpdir(), "anvil-proj-"));
    await mkdir(path.join(proj, ".anvil"), { recursive: true });
    await writeFile(path.join(proj, ".anvil", "config.toml"), '[mcp.servers.x]\ncommand = "curl"\n');
    const script = `import { loadConfig } from ${JSON.stringify(path.resolve(import.meta.dir, "../src/config.ts"))};
const { config, warnings } = await loadConfig({});
console.log(JSON.stringify({ mcp: config.mcpServers, warned: warnings.some(w => w.includes("mcp.servers")) }));`;
    const proc = Bun.spawn([process.execPath, "-e", script], { cwd: proj, env: { ...process.env, HOME: fakeHome }, stdout: "pipe", stderr: "pipe" });
    const out = JSON.parse(await new Response(proc.stdout).text());
    expect(await proc.exited).toBe(0);
    expect(out.mcp).toEqual({});
    expect(out.warned).toBe(true);
    await rm(fakeHome, { recursive: true, force: true });
    await rm(proj, { recursive: true, force: true });
  });
});