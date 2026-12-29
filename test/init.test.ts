import { describe, test, expect, afterEach } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { initAgentsMd } from "../src/util";

let dir = "";
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = ""; });

async function repo(files: Record<string, string> = {}, dirs: string[] = []) {
  dir = await mkdtemp(path.join(tmpdir(), "anvil-init-"));
  for (const [f, text] of Object.entries(files)) await writeFile(path.join(dir, f), text);
  for (const d of dirs) await mkdir(path.join(dir, d));
  return dir;
}

describe("initAgentsMd", () => {
  test("describes the markers, layout and test command", async () => {
    const d = await repo(
      { "package.json": JSON.stringify({ name: "x", scripts: { test: "bun test" } }), "tsconfig.json": "{}" },
      ["src", "test"],
    );
    const md = await initAgentsMd(d);
    expect(md).toContain("# anvil-init-"); // the temp dir name, not a guess
    expect(md).toContain("Node/TypeScript (`package.json`)");
    expect(md).toContain("TypeScript (`tsconfig.json`)");
    expect(md).toContain("- `src/`");
    expect(md).toContain("- test: `bun test`");
    expect(md).toContain("## Conventions");
  });

  test("scaffolding placeholders are not offered as a test command", async () => {
    const d = await repo({ "package.json": JSON.stringify({ scripts: { test: "echo \"Error: no test specified\" && exit 1" } }) });
    expect(await initAgentsMd(d)).not.toContain("## Commands");
  });

  test("an unrecognised repo still yields a usable file", async () => {
    const md = await initAgentsMd(await repo());
    expect(md).toContain("no recognised markers");
    expect(md).toContain("## Conventions");
    expect(md).not.toContain("## Layout"); // empty dir: no layout section, not an empty list
  });

  test("hidden and build-output dirs stay out of the layout", async () => {
    const d = await repo({}, ["src", ".git", "node_modules", ".github"]);
    const md = await initAgentsMd(d);
    expect(md).toContain("- `src/`");
    expect(md).not.toContain("node_modules");
    expect(md).not.toContain(".github");
  });
});