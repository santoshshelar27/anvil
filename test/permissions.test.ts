import { describe, test, expect } from "bun:test";
import { PermissionEngine } from "../src/permissions";

describe("PermissionEngine", () => {
  test("deny patterns win over everything", () => {
    const e = new PermissionEngine("full-auto", ["bash(*)"], ["bash(rm *)"]);
    expect(e.evaluate("bash", "exec", "rm -rf x").action).toBe("deny");
    expect(e.evaluate("bash", "exec", "git status").action).toBe("allow");
  });

  test("allow patterns beat mode", () => {
    const e = new PermissionEngine("default", ["bash(git *)"], []);
    expect(e.evaluate("bash", "exec", "git status").action).toBe("allow");
    expect(e.evaluate("bash", "exec", "npm install").action).toBe("ask");
  });

  test("read tools are always allowed", () => {
    const e = new PermissionEngine("plan", [], []);
    expect(e.evaluate("read", "read", "a.ts").action).toBe("allow");
    expect(e.evaluate("grep", "read", "foo").action).toBe("allow");
  });

  test("default mode asks for write/exec", () => {
    const e = new PermissionEngine("default", [], []);
    expect(e.evaluate("write", "write", "a.ts").action).toBe("ask");
    expect(e.evaluate("bash", "exec", "ls").action).toBe("ask");
  });

  test("plan mode denies writes, allows exec-as-ask", () => {
    const e = new PermissionEngine("plan", [], []);
    expect(e.evaluate("write", "write", "a.ts").action).toBe("deny");
    expect(e.evaluate("edit", "write", "a.ts").action).toBe("deny");
    expect(e.evaluate("bash", "exec", "ls").action).toBe("ask");
  });

  test("full-auto allows writes and execs", () => {
    const e = new PermissionEngine("full-auto", [], []);
    expect(e.evaluate("write", "write", "a.ts").action).toBe("allow");
    expect(e.evaluate("bash", "exec", "ls").action).toBe("allow");
  });

  test("remember() adds a session allow", () => {
    const e = new PermissionEngine("default", [], []);
    expect(e.evaluate("bash", "exec", "git status").action).toBe("ask");
    e.remember("bash(git *)");
    expect(e.evaluate("bash", "exec", "git status").action).toBe("allow");
    expect(e.evaluate("bash", "exec", "rm x").action).toBe("ask");
  });
});