import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadSkills, createSkillTool } from "../src/skills";
import { loadCommands, expandCommand } from "../src/commands";
import { ToolError } from "../src/tools";

const noop = (_: string) => {};
let dirs: string[]; // [0] = "home", [1] = "project" — later dirs override earlier ones

beforeEach(async () => {
  dirs = [await mkdtemp(path.join(tmpdir(), "anvil-skills-a-")), await mkdtemp(path.join(tmpdir(), "anvil-skills-b-"))];
});
afterEach(async () => {
  await Promise.all(dirs.map(d => rm(d, { recursive: true, force: true })));
});

const write = (i: number, file: string, text: string) => writeFile(path.join(dirs[i], file), text);

describe("skills", () => {
  test("directory <name>/SKILL.md and flat <name>.md both load; the index carries no body", async () => {
    await mkdir(path.join(dirs[0], "pdf"));
    await write(0, "pdf/SKILL.md", "---\ndescription: work with pdf files\n---\n\nUse pdftotext for extraction.");
    await write(0, "commit.md", "---\ndescription: commit messages\n---\nWrite the commit message.");
    const skills = await loadSkills([dirs[0]], noop);
    expect([...skills.keys()].sort()).toEqual(["commit", "pdf"]);
    expect(skills.get("pdf")!.description).toBe("work with pdf files");
    expect("body" in skills.get("pdf")!).toBe(false); // progressive disclosure: body stays on disk
  });

  test("a missing description or an empty body is skipped with a warning", async () => {
    const warns: string[] = [];
    await write(0, "nodesc.md", "---\nname: nodesc\n---\nbody");
    await write(0, "empty.md", "---\ndescription: d\n---\n   ");
    const skills = await loadSkills([dirs[0]], m => warns.push(m));
    expect(skills.size).toBe(0);
    expect(warns.length).toBe(2);
  });

  test("the earlier dir takes precedence over a same-named skill (home beats project)", async () => {
    await write(0, "x.md", "---\ndescription: home\n---\nhome body");
    await write(1, "x.md", "---\ndescription: project\n---\nproject body");
    const skills = await loadSkills([dirs[0], dirs[1]], noop);
    expect(skills.get("x")!.description).toBe("home");
  });

  test("the skill tool reads the body only when triggered, and rejects unknown names", async () => {
    await write(0, "s.md", "---\ndescription: d\n---\noriginal body");
    const skills = await loadSkills([dirs[0]], noop);
    const tool = createSkillTool(skills);
    expect(tool.kind).toBe("read");
    await write(0, "s.md", "---\ndescription: d\n---\nedited body"); // disk changed after load
    expect(await tool.execute({ name: "s" }, {} as any)).toContain("edited body"); // read at trigger, not at load
    try {
      await tool.execute({ name: "nope" }, {} as any);
      expect(true).toBe(false);
    } catch (e: any) {
      expect(e).toBeInstanceOf(ToolError);
      expect(e.message).toContain("unknown skill");
      expect(e.message).toContain("s"); // the error lists what is available
    }
  });
});

describe("commands", () => {
  test("loads *.md templates; the filename is the command name", async () => {
    await write(0, "commit.md", "---\ndescription: commit helper\n---\nCommit staged changes: $ARGUMENTS");
    const commands = await loadCommands([dirs[0]], noop);
    const c = commands.get("commit")!;
    expect(c.description).toBe("commit helper");
    expect(c.template).toBe("Commit staged changes: $ARGUMENTS");
  });

  test("an empty template is skipped with a warning", async () => {
    const warns: string[] = [];
    await write(0, "empty.md", "---\ndescription: d\n---\n");
    expect((await loadCommands([dirs[0]], m => warns.push(m))).size).toBe(0);
    expect(warns.length).toBe(1);
  });

  test("$ARGUMENTS expands everywhere; missing args become an empty string", () => {
    const c = { name: "fix", description: "", template: "fix $ARGUMENTS and $ARGUMENTS again" };
    expect(expandCommand(c, "the bug")).toBe("fix the bug and the bug again");
    expect(expandCommand(c, "")).toBe("fix  and  again");
  });
});