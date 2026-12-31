import path from "node:path";
import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import { parseFrontmatter } from "./agents";
import { ToolError, type ToolSpec } from "./tools";

// Skills (plan §322): SKILL.md-style progressive disclosure. Only name +
// description go into the system prompt; the body is read from disk only when
// the model triggers the `skill` tool, so a large skill catalog costs no
// context until it is used.
export type SkillDef = { name: string; description: string; file: string };

export function skillDirs(): string[] {
  // Home first, then project: a repo's .anvil/skills/ overrides a same-named
  // global skill, the same way .anvil/agents/ overrides ~/.anvil/agents/.
  return [path.join(homedir(), ".anvil", "skills"), path.join(process.cwd(), ".anvil", "skills")];
}

export async function loadSkills(dirs: string[], warn: (m: string) => void): Promise<Map<string, SkillDef>> {
  const skills = new Map<string, SkillDef>();
  for (const dir of dirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // no skills directory is not an error
    }
    for (const e of entries.filter(e => e.isDirectory() || e.name.endsWith(".md")).sort((a, b) => a.name.localeCompare(b.name))) {
      // <name>/SKILL.md or <name>.md; the body stays on disk until triggered.
      const file = e.isDirectory() ? path.join(dir, e.name, "SKILL.md") : path.join(dir, e.name);
      let text: string;
      try {
        text = await Bun.file(file).text();
      } catch {
        warn(`skills: ${e.name}: unreadable — skipping`); // one bad file must not kill the run
        continue;
      }
      const { meta, body } = parseFrontmatter(text);
      const name = meta.name || (e.isDirectory() ? e.name : e.name.slice(0, -".md".length));
      if (!meta.description) {
        warn(`skills: ${name}: missing description — skipping`); // description is the trigger text
        continue;
      }
      if (!body.trim()) {
        warn(`skills: ${name}: empty body — skipping`);
        continue;
      }
      if (skills.has(name)) {
        warn(`skills: ${name}: already loaded from higher-precedence directory — skipping duplicate`);
        continue;
      }
      skills.set(name, { name, description: meta.description, file });
    }
  }
  return skills;
}

export function createSkillTool(skills: Map<string, SkillDef>): ToolSpec {
  const list = () => [...skills.keys()].sort().join(", ") || "(none)";
  return {
    name: "skill",
    kind: "read", // loading instructions is read-only, but the engine still gates it like any tool
    description: `Load the full instructions of a skill before applying it. Available: ${list()}`,
    parameters: {
      type: "object",
      properties: { name: { type: "string", description: `Skill name. Available: ${list()}` } },
      required: ["name"],
    },
    execute: async args => {
      const name = String(args.name ?? "").trim();
      const skill = skills.get(name);
      if (!skill) throw new ToolError(`unknown skill "${name}"; available: ${list()}`);
      let text: string;
      try {
        text = await Bun.file(skill.file).text();
      } catch {
        throw new ToolError(`skill "${name}" is unreadable`);
      }
      return parseFrontmatter(text).body.trim() || text;
    },
  };
}