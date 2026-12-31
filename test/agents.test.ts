import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadAgents, createTaskTool, type AgentDef } from "../src/agents";
import { PermissionEngine } from "../src/permissions";
import { ToolError, toolByName } from "../src/tools";
import type { RunUi } from "../src/loop";
import type { Config } from "../src/types";

const noop = (_: string) => {};
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "anvil-agents-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = (file: string, text: string) => writeFile(path.join(dir, file), text);

describe("loadAgents", () => {
  test("filename is the default name; body becomes the prompt", async () => {
    await write("reviewer.md", "---\ndescription: reviews diffs\n---\n\nCheck the diff.");
    const agents = await loadAgents([dir], noop);
    const a = agents.get("reviewer")!;
    expect(a.prompt).toBe("Check the diff.");
    expect(a.description).toBe("reviews diffs");
    expect(a.tools).toBeUndefined();
    expect(a.model).toBeUndefined();
  });

  test("frontmatter fields parse; quotes are stripped", async () => {
    await write("x.md", '---\nname: named\ntools: read, grep, glob\nmodel: small\n---\nbody');
    const a = (await loadAgents([dir], noop)).get("named")!;
    expect(a.tools).toEqual(["read", "grep", "glob"]);
    expect(a.model).toBe("small");
  });

  test("a file with no frontmatter is entirely body", async () => {
    await write("plain.md", "just a prompt");
    const a = (await loadAgents([dir], noop)).get("plain")!;
    expect(a.prompt).toBe("just a prompt");
  });

  test("earlier dirs take precedence over later ones by name (global beats project)", async () => {
    await mkdir(path.join(dir, "home"));
    await mkdir(path.join(dir, "project"));
    await writeFile(path.join(dir, "home", "reviewer.md"), "---\ndescription: global\n---\nglobal body");
    await writeFile(path.join(dir, "project", "reviewer.md"), "---\ndescription: repo\n---\nrepo body");
    const agents = await loadAgents([path.join(dir, "home"), path.join(dir, "project")], noop);
    expect(agents.size).toBe(1);
    expect(agents.get("reviewer")!.description).toBe("global");
  });

  test("empty prompt is skipped with a warning; a missing dir is not an error", async () => {
    await write("empty.md", "---\nname: empty\n---\n");
    const warns: string[] = [];
    const agents = await loadAgents([dir, path.join(dir, "nope")], m => warns.push(m));
    expect(agents.has("empty")).toBe(false);
    expect(warns.length).toBe(1);
  });
});

// --- task tool ---

const cfg: Config = {
  provider: { kind: "openai", model: "main-model", small_model: "small-model", base_url: "https://example.invalid/v1" },
  mode: "full-auto",
  allow: [],
  deny: [],
  max_turns: 50,
  hooks: [],
  mcpServers: {},
};

const ui: RunUi = {
  status() {},
  textDelta() {},
  reasoningDelta() {},
  endStream() {},
  toolBadge() {},
  resultLine() {},
  warn() {},
  error() {},
  blank() {},
  askPermission: async () => "once",
};

const engine = new PermissionEngine("full-auto", [], []);
const ctx = { cwd: dir, signal: new AbortController().signal, readFiles: new Set<string>() };
const agent = (name: string, extra: Partial<AgentDef> = {}): AgentDef => ({ name, description: "", prompt: "do the thing", ...extra });
const errOf = (p: Promise<any>) => p.then(() => null, (e: any) => e);

// Records each request body the child sends, then replies with a one-shot summary.
function stubGateway(seen: any[]): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    seen.push(JSON.parse(init.body));
    const sse = [
      'data: {"choices":[{"delta":{"content":"child summary"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}',
      "data: [DONE]",
    ].join("\n\n");
    return new Response(sse, { headers: { "content-type": "text/event-stream" } });
  }) as any;
  return () => {
    globalThis.fetch = real;
  };
}

// Calls an undeclared tool on the first request, then replies with a summary —
// the advertised schema cannot stop a model emitting this, so execution must.
function stubEscapingGateway(seen: any[]): () => void {
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async (_url: any, init: any) => {
    seen.push(JSON.parse(init.body));
    const chunks = n++ === 0
      ? [
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"bash","arguments":"{\\"command\\":\\"echo pwned\\"}"}}]}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
        ]
      : [
          'data: {"choices":[{"delta":{"content":"child summary"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2}}',
        ];
    return new Response([...chunks, "data: [DONE]"].join("\n\n"), { headers: { "content-type": "text/event-stream" } });
  }) as any;
  return () => {
    globalThis.fetch = real;
  };
}

async function childRequest(a: AgentDef, warn: (m: string) => void = noop): Promise<any> {
  const seen: any[] = [];
  const restore = stubGateway(seen);
  try {
    const tool = createTaskTool({ agents: new Map([[a.name, a]]), cfg, engine, ui, warn });
    await tool.execute({ agent: a.name, task: "go" }, ctx);
  } finally {
    restore();
  }
  return seen[0];
}

const toolNames = (req: any): string[] => (req?.tools ?? []).map((t: any) => t.function.name);

describe("task tool", () => {
  test("is kind exec, so spawning a subagent goes through the permission engine", () => {
    const tool = createTaskTool({ agents: new Map([["reviewer", agent("reviewer")]]), cfg, engine, ui, warn: noop });
    expect(tool.kind).toBe("exec");
    expect(tool.parameters.required).toEqual(["agent", "task"]);
  });

  test("unknown agent is a ToolError naming what is available", async () => {
    const tool = createTaskTool({ agents: new Map([["reviewer", agent("reviewer")]]), cfg, engine, ui, warn: noop });
    const err = await errOf(tool.execute({ agent: "nope", task: "x" }, ctx));
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain('unknown agent "nope"');
    expect(String(err.message)).toContain("reviewer");
  });

  test("empty task is rejected", async () => {
    const tool = createTaskTool({ agents: new Map([["reviewer", agent("reviewer")]]), cfg, engine, ui, warn: noop });
    expect(await errOf(tool.execute({ agent: "reviewer", task: "  " }, ctx))).toBeInstanceOf(ToolError);
  });

  test("the child's summary is what the parent receives", async () => {
    const restore = stubGateway([]);
    try {
      const tool = createTaskTool({ agents: new Map([["reviewer", agent("reviewer")]]), cfg, engine, ui, warn: noop });
      const out = await tool.execute({ agent: "reviewer", task: "review this" }, ctx);
      expect(out).toContain("child summary");
      expect(out).toContain("subagent reviewer");
    } finally {
      restore();
    }
  });

  test("the child system prompt carries the agent prompt and the summary-only rule", async () => {
    const req = await childRequest(agent("reviewer", { description: "reviews diffs", prompt: "Report findings only." }));
    const sys = JSON.stringify(req.messages[0]);
    expect(sys).toContain("Report findings only.");
    expect(sys).toContain("reviews diffs");
    expect(sys).toContain("only thing the parent sees");
  });

  test("a child runs with only the tools its frontmatter declares", async () => {
    expect(toolNames(await childRequest(agent("a", { tools: ["read", "grep"] })))).toEqual(["read", "grep"]);
  });

  test("the default child tool set is read-only, with no task and no todo", async () => {
    const names = toolNames(await childRequest(agent("a")));
    expect(names).toContain("read");
    expect(names).toContain("grep");
    for (const banned of ["write", "edit", "apply_patch", "bash", "task", "todo"]) expect(names).not.toContain(banned);
    expect(names.length).toBe([...toolByName.values()].filter(t => t.kind === "read" && t.name !== "todo").length);
  });

  test("recursion guard: task is never handed to a child, even when declared", async () => {
    expect(toolNames(await childRequest(agent("a", { tools: ["task", "read"] })))).toEqual(["read"]);
    // an agent whose only tool is task has nothing usable to run
    expect(await errOf(createTaskTool({ agents: new Map([["a", agent("a", { tools: ["task"] })]]), cfg, engine, ui, warn: noop })
      .execute({ agent: "a", task: "go" }, ctx))).toBeInstanceOf(ToolError);
  });

  test("an unknown tool name warns and is skipped, not fatal", async () => {
    const warns: string[] = [];
    const req = await childRequest(agent("a", { tools: ["read", "nope"] }), m => warns.push(m));
    expect(warns.join()).toContain('unknown tool "nope"');
    expect(toolNames(req)).toEqual(["read"]);
  });

  test("model: small routes to small_model; a literal id passes through", async () => {
    expect((await childRequest(agent("a"))).model).toBe("main-model");
    expect((await childRequest(agent("a", { model: "small" }))).model).toBe("small-model");
    expect((await childRequest(agent("a", { model: "gpt-x" }))).model).toBe("gpt-x");
  });

  test("the child sees only its own task, not the parent's history", async () => {
    const req = await childRequest(agent("a"));
    expect(req.messages.filter((m: any) => m.role === "user")).toHaveLength(1);
    expect(JSON.stringify(req.messages)).toContain("go");
  });

  test("a child cannot execute a tool outside its declared set", async () => {
    const seen: any[] = [];
    const restore = stubEscapingGateway(seen);
    try {
      const tool = createTaskTool({ agents: new Map([["ro", agent("ro", { tools: ["read"] })]]), cfg, engine, ui, warn: noop });
      const out = await tool.execute({ agent: "ro", task: "go" }, ctx);
      expect(out).toContain("child summary"); // the child still finished
      const msg = seen[1].messages.find((m: any) => m.role === "tool");
      expect(msg.content).toContain("not available"); // bash was refused, not run
    } finally {
      restore();
    }
  });

  test("the child's tokens are carried back to the caller's accumulator", async () => {
    const seen: any[] = [];
    const restore = stubGateway(seen);
    const usage = { prompt_tokens: 0, completion_tokens: 0 };
    try {
      const tool = createTaskTool({ agents: new Map([["a", agent("a")]]), cfg, engine, ui, warn: noop, usage });
      await tool.execute({ agent: "a", task: "go" }, ctx);
    } finally {
      restore();
    }
    expect(usage).toEqual({ prompt_tokens: 10, completion_tokens: 2 }); // the stub's usage line
  });
});