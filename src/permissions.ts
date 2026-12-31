import type { PermissionMode, ToolKind } from "./types";
import { hasShellMeta, matchAllowPattern } from "./util";

export type Verdict = { action: "allow" | "ask" | "deny"; reason: string };

export class PermissionEngine {
  mode: PermissionMode;
  deny: string[];
  allow: string[];
  sessionAllow = new Set<string>(); // patterns approved with "always" this session

  constructor(mode: PermissionMode, allow: string[], deny: string[]) {
    this.mode = mode;
    this.allow = [...allow];
    this.deny = [...deny];
  }

  evaluate(name: string, kind: ToolKind, subject: string): Verdict {
    for (const p of this.deny) {
      if (matchAllowPattern(p, name, subject)) return { action: "deny", reason: `denied by pattern "${p}"` };
    }
    // Do not let bash allow rules auto-approve chained commands, substitutions,
    // redirections, or newlines (e.g. `bash(git *)` must not allow `git status; id`).
    if (!(name === "bash" && hasShellMeta(subject))) {
      for (const p of [...this.allow, ...this.sessionAllow]) {
        if (matchAllowPattern(p, name, subject)) return { action: "allow", reason: `allowed by pattern "${p}"` };
      }
    }
    if (kind === "read") return { action: "allow", reason: "read-only tool" };
    // Containment is already enforced inside write/edit/apply_patch by escapesWorkspace, so
    // this branch only decides whether to ask; a path outside cwd is still blocked there.
    // `task` is kind "exec", so spawning a subagent still prompts in this mode.
    if (this.mode === "accept-edits" && kind === "write") return { action: "allow", reason: "accept-edits mode: file edit" };
    if (this.mode === "full-auto") return { action: "allow", reason: "full-auto mode" };
    if (this.mode === "plan" && kind === "write") return { action: "deny", reason: "plan mode: file modification is not allowed" };
    return { action: "ask", reason: "requires approval" };
  }

  remember(pattern: string): void {
    this.sessionAllow.add(pattern);
  }
}