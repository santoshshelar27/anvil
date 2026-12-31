import path from "node:path";
import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import { parseFrontmatter } from "./agents";

// Custom slash commands (plan §322): markdown templates in ~/.anvil/commands/
// and ./.anvil/commands/. Typing /name args replaces $ARGUMENTS in the template
// and runs the result as an ordinary user turn, so every tool call inside it is
// gated by the permission engine like any other input.
export type CommandDef = { name: string; description: string; template: string };

export function commandDirs(): string[] {
  return [path.join(homedir(), ".anvil", "commands"), path.join(process.cwd(), ".anvil", "commands")];
}

export async function loadCommands(dirs: string[], warn: (m: string) => void): Promise<Map<string, CommandDef>> {
  const commands = new Map<string, CommandDef>();
  for (const dir of dirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // no commands directory is not an error
    }
    for (const e of entries.filter(e => e.isFile() && e.name.endsWith(".md")).sort((a, b) => a.name.localeCompare(b.name))) {
      let text: string;
      try {
        text = await Bun.file(path.join(dir, e.name)).text();
      } catch {
        warn(`commands: ${e.name}: unreadable — skipping`);
        continue;
      }
      const { meta, body } = parseFrontmatter(text);
      const name = meta.name || e.name.slice(0, -".md".length);
      if (!body.trim()) {
        warn(`commands: ${name}: empty template — skipping`);
        continue;
      }
      if (commands.has(name)) {
        warn(`commands: ${name}: already loaded from higher-precedence directory — skipping duplicate`);
        continue;
      }
      commands.set(name, { name, description: meta.description ?? "", template: body.trim() });
    }
  }
  return commands;
}

export function expandCommand(cmd: CommandDef, args: string): string {
  return cmd.template.replaceAll("$ARGUMENTS", args).trim();
}