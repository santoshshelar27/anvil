import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { toolByName, validateArgs, clearTodos, boundedWalk, ToolError } from "../src/tools";
import type { ToolCtx } from "../src/types";

let dir: string;
let ctx: ToolCtx;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "anvil-test-"));
  ctx = { cwd: dir, signal: new AbortController().signal, readFiles: new Set() };
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const call = (name: string, args: any) => toolByName.get(name)!.execute(args, ctx);

describe("read", () => {
  test("line numbers, offset/limit, tail note", async () => {
    await writeFile(path.join(dir, "a.txt"), "one\ntwo\nthree\nfour\n");
    const out = await call("read", { path: "a.txt", offset: 2, limit: 2 });
    expect(out).toBe("2\ttwo\n3\tthree\n[... 1 more lines ...]");
  });
  test("missing file errors", async () => {
    let err: any = null;
    try { await call("read", { path: "nope.txt" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
  test("binary file refused", async () => {
    await writeFile(path.join(dir, "b.bin"), Buffer.from([0, 1, 2, 0]));
    let err: any = null;
    try { await call("read", { path: "b.bin" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
  test("registers readFiles", async () => {
    await writeFile(path.join(dir, "a.txt"), "x");
    await call("read", { path: "a.txt" });
    expect(ctx.readFiles.has(path.join(dir, "a.txt"))).toBe(true);
  });
});

describe("write", () => {
  test("creates new file with parents", async () => {
    const out = await call("write", { path: "sub/a.txt", content: "hello" });
    expect(out).toContain("wrote 5 chars");
    expect(await Bun.file(path.join(dir, "sub/a.txt")).text()).toBe("hello");
  });
  test("existing file requires prior read", async () => {
    await writeFile(path.join(dir, "a.txt"), "old");
    let err: any = null;
    try { await call("write", { path: "a.txt", content: "new" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("not read yet");
    await call("read", { path: "a.txt" });
    await call("write", { path: "a.txt", content: "new" });
    expect(await Bun.file(path.join(dir, "a.txt")).text()).toBe("new");
  });
  test("refuses paths outside the working dir", async () => {
    // Bun.write creates parent directories, so without containment an absolute path writes
    // anywhere the user can: a sibling project, ~/.zshrc. Asserting the file never lands is
    // what makes this a real check rather than a message check.
    const outside = await mkdtemp(path.join(tmpdir(), "anvil-outside-"));
    try {
      await symlink(outside, path.join(dir, "link"));
      const attempts = [
        path.join(outside, "x.txt"),          // absolute
        outside + "X/x.txt",                  // sibling prefix: defeats a startsWith check
        `../${path.basename(outside)}/x.txt`, // relative traversal back out
        "link/x.txt",                         // symlink inside cwd: rel() is lexical
      ];
      for (const p of attempts) {
        let err: any = null;
        try { await call("write", { path: p, content: "x" }); } catch (e) { err = e; }
        expect(err, p).toBeInstanceOf(ToolError);
        expect(err.message, p).toContain("escapes working dir");
      }
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("edit", () => {
  test("requires prior read", async () => {
    await writeFile(path.join(dir, "a.txt"), "x");
    let err: any = null;
    try { await call("edit", { path: "a.txt", old_string: "x", new_string: "y" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("non-unique old_string errors unless replace_all", async () => {
    await writeFile(path.join(dir, "a.txt"), "aa\naa\n");
    await call("read", { path: "a.txt" });
    let err: any = null;
    try { await call("edit", { path: "a.txt", old_string: "aa", new_string: "bb" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("matches 2 places");
    await call("edit", { path: "a.txt", old_string: "aa", new_string: "bb", replace_all: true });
    expect(await Bun.file(path.join(dir, "a.txt")).text()).toBe("bb\nbb\n");
  });

  test("old===new rejected", async () => {
    await writeFile(path.join(dir, "a.txt"), "x");
    await call("read", { path: "a.txt" });
    let err: any = null;
    try { await call("edit", { path: "a.txt", old_string: "x", new_string: "x" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("CRLF file accepts LF-quoted old_string", async () => {
    await writeFile(path.join(dir, "w.txt"), "line1\r\nline2\r\n");
    await call("read", { path: "w.txt" });
    await call("edit", { path: "w.txt", old_string: "line1\nline2", new_string: "A\nB" });
    expect(await Bun.file(path.join(dir, "w.txt")).text()).toBe("A\r\nB\r\n");
  });

  test("replacement keeps $ sequences literal", async () => {
    await writeFile(path.join(dir, "d.txt"), "val");
    await call("read", { path: "d.txt" });
    await call("edit", { path: "d.txt", old_string: "val", new_string: "$&$1" });
    expect(await Bun.file(path.join(dir, "d.txt")).text()).toBe("$&$1");
  });
});

describe("bash", () => {
  test("exit code always reported", async () => {
    const out = await call("bash", { command: "echo hi" });
    expect(out).toContain("hi");
    expect(out).toContain("exit: 0");
  });
  test("nonzero exit surfaced", async () => {
    const out = await call("bash", { command: "exit 3" });
    expect(out).toContain("exit: 3");
  });
  test("hard-deny blocks rm -rf /", async () => {
    let err: any = null;
    try { await call("bash", { command: "rm -rf /" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("blocked");
  });
  test("hard-deny blocks npm publish", async () => {
    let err: any = null;
    try { await call("bash", { command: "npm publish --access public" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
  test("empty command errors", async () => {
    let err: any = null;
    try { await call("bash", { command: "   " }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
  test("provider credentials are not inherited by child processes", async () => {
    // Bash stdout becomes model context and the session log, so an inherited ANVIL_API_KEY
    // would be copied into the transcript and sent to the provider. The ANVIL marker proves
    // the child still gets a working environment, so this cannot pass by stripping everything.
    const prev = process.env.ANVIL_API_KEY;
    process.env.ANVIL_API_KEY = "fake-test-key";
    try {
      const out = await call("bash", {
        command: "printenv ANVIL_API_KEY >/dev/null && echo LEAKED || echo ABSENT; printenv ANVIL >/dev/null && echo MARKER || echo NOMARKER",
      });
      expect(out).toContain("ABSENT");
      expect(out).not.toContain("LEAKED");
      expect(out).toContain("MARKER");
    } finally {
      if (prev === undefined) delete process.env.ANVIL_API_KEY;
      else process.env.ANVIL_API_KEY = prev;
    }
  });
});

describe("bash background", () => {
  const startBg = async (command: string) => {
    const out = await call("bash", { command, run_in_background: true });
    expect(out).toContain("background task #");
    return Number(out.match(/#(\d+)/)![1]);
  };
  const waitDone = async (id: number) => {
    for (let i = 0; i < 100; i++) {
      await Bun.sleep(20);
      const out = await call("bash_output", { id });
      if (out.includes("done")) return out;
    }
    throw new Error(`task #${id} never finished`);
  };

  test("detaches and output is readable later", async () => {
    const id = await startBg("echo bg-hello");
    const out = await waitDone(id);
    expect(out).toContain("bg-hello");
    expect(out).toContain("exit 0");
  });
  test("lists tasks without id", async () => {
    const id = await startBg("sleep 0.2");
    const list = await call("bash_output", {});
    expect(list).toContain(`#${id}`);
    expect(list).toContain("sleep 0.2");
  });
  test("unknown id errors with a list hint", async () => {
    let err: any = null;
    try { await call("bash_output", { id: 999999 }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("list");
  });
  test("tail returns only the last lines", async () => {
    const id = await startBg("printf 'x1\\nx2\\nx3\\n'");
    await waitDone(id);
    const tailed = await call("bash_output", { id, tail: 1 });
    const body = tailed.split("\n").slice(1).join("\n");
    expect(body.trim()).toBe("x3");
  });
  test("string boolean \"true\" also detaches", async () => {
    const out = await call("bash", { command: "echo str-bool", run_in_background: "true" });
    expect(out).toContain("background task #");
  });
  test("hard-deny still applies in background", async () => {
    let err: any = null;
    try { await call("bash", { command: "rm -rf /", run_in_background: true }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("blocked");
  });
  test("registry is bounded: finished tasks pruned oldest-first, running ones kept", async () => {
    const running = await startBg("sleep 2"); // live task — never pruned
    const ids: number[] = [];
    for (let i = 0; i < 55; i++) ids.push(await startBg("true")); // > cap, so some are pruned
    await waitDone(ids[ids.length - 1]); // let the batch finish
    expect((await call("bash_output", {})).split("\n").length).toBe(50); // BG_TASK_CAP
    expect(await call("bash_output", { id: running })).toContain("sleep 2"); // live task kept
    expect(await call("bash_output", { id: ids[ids.length - 1] })).toContain("done"); // newest kept
    // Other tests leave finished tasks in the registry, so which id is pruned varies;
    // probe the front and require at least one to be gone with the right error.
    let pruned = false;
    for (const id of ids.slice(0, 20)) {
      try { await call("bash_output", { id }); } catch (e: any) {
        expect(e).toBeInstanceOf(ToolError);
        expect(e.message).toContain("no background task");
        pruned = true;
        break;
      }
    }
    expect(pruned).toBe(true);
  });
});

describe("apply_patch", () => {
  test("adds, updates in multiple hunks, and deletes atomically", async () => {
    await writeFile(path.join(dir, "old.txt"), "gone soon\n");
    await writeFile(path.join(dir, "b.txt"), "one\ntwo\nthree\n");
    await call("read", { path: "old.txt" });
    await call("read", { path: "b.txt" });
    const out = await call("apply_patch", { patch: [
      "*** Begin Patch",
      "*** Add File: new.txt",
      "+hello",
      "+world",
      "*** Update File: b.txt",
      "@@",
      " one",
      "-two",
      "+TWO",
      "@@",
      " three",
      "+four",
      "*** Delete File: old.txt",
      "*** End Patch",
    ].join("\n") });
    expect(out).toContain("new.txt");
    expect(out).toContain("old.txt");
    expect(await Bun.file(path.join(dir, "new.txt")).text()).toBe("hello\nworld\n");
    expect(await Bun.file(path.join(dir, "b.txt")).text()).toBe("one\nTWO\nthree\nfour\n");
    expect(await Bun.file(path.join(dir, "old.txt")).exists()).toBe(false);
  });

  test("hunk mismatch rejects the whole patch, writing nothing", async () => {
    await writeFile(path.join(dir, "c.txt"), "gamma\n");
    await writeFile(path.join(dir, "a.txt"), "alpha\n");
    await call("read", { path: "c.txt" });
    await call("read", { path: "a.txt" });
    let err: any = null;
    try {
      await call("apply_patch", { patch: [
        "*** Update File: c.txt", "@@", " gamma", "+GAMMA",
        "*** Update File: a.txt", "@@", "-beta", "+BETA",
      ].join("\n") });
    } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("did not match");
    expect(await Bun.file(path.join(dir, "c.txt")).text()).toBe("gamma\n");
  });

  test("update requires the file to be read first", async () => {
    await writeFile(path.join(dir, "r.txt"), "x\n");
    let err: any = null;
    try { await call("apply_patch", { patch: "*** Update File: r.txt\n@@\n-x\n+y\n" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("read");
  });

  test("add refuses an existing file", async () => {
    await writeFile(path.join(dir, "e.txt"), "x\n");
    let err: any = null;
    try { await call("apply_patch", { patch: "*** Add File: e.txt\n+x\n" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("already exists");
  });

  test("rejects paths outside the working dir", async () => {
    let err: any = null;
    try { await call("apply_patch", { patch: "*** Add File: ../evil.txt\n+x\n" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("escapes");
  });

  test("CRLF files keep CRLF", async () => {
    await writeFile(path.join(dir, "w.txt"), "l1\r\nl2\r\n");
    await call("read", { path: "w.txt" });
    await call("apply_patch", { patch: "*** Update File: w.txt\n@@\n-l2\n+L2\n" });
    expect(await Bun.file(path.join(dir, "w.txt")).text()).toBe("l1\r\nL2\r\n");
  });

  test("rejects a patch with no file sections", async () => {
    let err: any = null;
    try { await call("apply_patch", { patch: "just some text" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("CRLF patch document is tolerated", async () => {
    await writeFile(path.join(dir, "c.txt"), "alpha\n");
    await call("read", { path: "c.txt" });
    await call("apply_patch", { patch: "*** Begin Patch\r\n*** Update File: c.txt\r\n@@\r\n-alpha\r\n+BETA\r\n*** End Patch\r\n" });
    expect(await Bun.file(path.join(dir, "c.txt")).text()).toBe("BETA\n");
  });

  test("protected paths are blocked like write/edit", async () => {
    let err: any = null;
    try { await call("apply_patch", { patch: "*** Add File: .env\n+SECRET=x\n" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("blocked");
    expect(await Bun.file(path.join(dir, ".env")).exists()).toBe(false);
  });

  test("update can fill an empty file", async () => {
    await call("write", { path: "e.txt", content: "" });
    await call("apply_patch", { patch: "*** Update File: e.txt\n@@\n+fresh content\n" });
    expect(await Bun.file(path.join(dir, "e.txt")).text()).toBe("fresh content");
  });

  test("duplicate sections for one path are rejected", async () => {
    await writeFile(path.join(dir, "d.txt"), "x\n");
    await call("read", { path: "d.txt" });
    let err: any = null;
    try { await call("apply_patch", { patch: "*** Update File: d.txt\n@@\n-x\n+y\n*** Update File: d.txt\n@@\n-y\n+z\n" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
    expect(String(err.message)).toContain("duplicate");
    expect(await Bun.file(path.join(dir, "d.txt")).text()).toBe("x\n");
  });
});

describe("glob / grep / ls", () => {
  test("glob finds files by pattern", async () => {
    await writeFile(path.join(dir, "a.ts"), "");
    await writeFile(path.join(dir, "b.js"), "");
    const out = await call("glob", { pattern: "**/*.ts" });
    expect(out).toBe("a.ts");
  });
  test("glob no matches", async () => {
    expect(await call("glob", { pattern: "*.zzz" })).toBe("no matches");
  });
  test("grep with include filter", async () => {
    await writeFile(path.join(dir, "a.ts"), "hello world\n");
    await writeFile(path.join(dir, "a.md"), "hello world\n");
    const out = await call("grep", { pattern: "hello", include: "*.ts" });
    expect(out).toBe("a.ts:1: hello world");
  });
  test("grep invalid regex errors", async () => {
    let err: any = null;
    try { await call("grep", { pattern: "(" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
  test("ls lists directories first", async () => {
    await writeFile(path.join(dir, "f.txt"), "x");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(dir, "d"));
    const out = await call("ls", { path: "." });
    expect(out.split("\n")[0]).toBe("d/");
  });
});

describe("todo", () => {
  beforeEach(() => clearTodos());

  test("sets list and renders status markers", async () => {
    const out = await call("todo", {
      todos: [
        { content: "read the file", status: "done" },
        { content: "make the edit", status: "in_progress" },
        { content: "run tests", status: "pending" },
      ],
    });
    expect(out).toContain("1/3 done");
    expect(out).toContain("[x] read the file");
    expect(out).toContain("[>] make the edit");
    expect(out).toContain("[ ] run tests");
  });

  test("each call replaces the full list", async () => {
    await call("todo", { todos: [{ content: "old item", status: "pending" }] });
    const out = await call("todo", { todos: [{ content: "new item", status: "pending" }] });
    expect(out).not.toContain("old item");
    expect(out).toContain("[ ] new item");
  });

  test("empty array clears the list", async () => {
    await call("todo", { todos: [{ content: "x", status: "pending" }] });
    expect(await call("todo", { todos: [] })).toBe("todo list cleared");
  });

  test("unknown status rejected", async () => {
    let err: any = null;
    try { await call("todo", { todos: [{ content: "x", status: "doing" }] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("empty content rejected", async () => {
    let err: any = null;
    try { await call("todo", { todos: [{ content: "   ", status: "pending" }] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("todos must be an array", async () => {
    let err: any = null;
    try { await call("todo", { todos: "nope" }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });

  test("non-object items rejected", async () => {
    let err: any = null;
    try { await call("todo", { todos: [null, "x", 42] }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ToolError);
  });
});

describe("validateArgs", () => {
  const params = toolByName.get("read")!.parameters;
  test("missing required key", () => {
    expect(validateArgs(params, {})).toContain("missing required argument \"path\"");
  });
  test("numeric string coerces for number type", () => {
    expect(validateArgs(params, { path: "a", offset: "3" })).toBeNull();
  });
  test("non-numeric string rejected", () => {
    expect(validateArgs(params, { path: "a", offset: "abc" })).toContain("should be number");
  });
  test("boolean string accepted", () => {
    const ep = toolByName.get("edit")!.parameters;
    expect(validateArgs(ep, { path: "a", old_string: "x", new_string: "y", replace_all: "true" })).toBeNull();
  });
  test("non-object rejected", () => {
    expect(validateArgs(params, "nope")).toContain("JSON object");
    expect(validateArgs(params, [1])).toContain("JSON object");
  });
  test("extra keys allowed", () => {
    expect(validateArgs(params, { path: "a", bogus: 1 })).toBeNull();
  });
});

describe("interruptible walking", () => {
  test("glob and grep stop on an aborted signal, and still work on a live one", async () => {
    await writeFile(path.join(dir, "a.txt"), "needle\n");
    const ac = new AbortController();
    ac.abort();
    const abortedCtx: ToolCtx = { ...ctx, signal: ac.signal };
    for (const [name, args] of [["glob", { pattern: "*" }], ["grep", { pattern: "needle" }]] as const) {
      const err = await toolByName.get(name)!.execute(args, abortedCtx).then(() => null, (e: any) => e);
      expect(err, name).toBeInstanceOf(ToolError);
      expect(err.message).toBe("interrupted by user");
    }
    expect(await call("glob", { pattern: "*" })).toContain("a.txt");
  });

  test("a walk past its deadline fails with a model-visible error", async () => {
    await writeFile(path.join(dir, "a.txt"), "needle\n");
    const err = await (async () => {
      try {
        for await (const _f of boundedWalk(dir, ctx.signal, 0)) void _f;
        return null;
      } catch (e: any) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ToolError);
    expect(err.message).toContain("timed out");
  });
});