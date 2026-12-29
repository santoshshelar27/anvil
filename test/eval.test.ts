import { describe, test, expect } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TASKS } from "../scripts/eval";

// A verifier that always returned true would make every eval pass vacuously, so
// each one is checked against a directory where the task was NOT done. A throw
// counts as "not passed" too — failing loudly is fine, reporting success is not.
async function verifySafely(dir: string, t: (typeof TASKS)[number], answer = "no idea"): Promise<boolean> {
  try {
    return await t.verify(dir, answer);
  } catch {
    return false;
  }
}

async function withDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "anvil-evaltest-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const task = (id: string) => {
  const t = TASKS.find(x => x.id === id);
  if (!t) throw new Error(`missing task ${id}`);
  return t;
};

describe("eval verifiers", () => {
  test("no verifier reports success on an untouched fixture", async () => {
    for (const t of TASKS) {
      await withDir(async dir => {
        for (const [name, content] of Object.entries(t.files ?? {})) await writeFile(path.join(dir, name), content);
        expect(await verifySafely(dir, t), `${t.id} passed without the work being done`).toBe(false);
      });
    }
  });

  test("verifiers pass once the work is actually done", async () => {
    await withDir(async dir => {
      await writeFile(path.join(dir, "hello.txt"), "hello world");
      expect(await verifySafely(dir, task("create-file"), "")).toBe(true);

      await writeFile(path.join(dir, "notes.md"), "omega beta\nsecond line\n");
      expect(await verifySafely(dir, task("seeded-edit"), "")).toBe(true);

      await writeFile(path.join(dir, "count.txt"), "2\n");
      expect(await verifySafely(dir, task("count-files"), "")).toBe(true);

      expect(await verifySafely(dir, task("find-string"), "it is hay2.md")).toBe(true);

      await writeFile(path.join(dir, "list.txt"), "one\ntwo\nthird\n");
      expect(await verifySafely(dir, task("append-line"), "")).toBe(true);

      await writeFile(path.join(dir, "marker.txt"), "done");
      expect(await verifySafely(dir, task("run-command"), "")).toBe(true);
    });
  });

  test("a partially-done edit does not pass", async () => {
    await withDir(async dir => {
      await writeFile(path.join(dir, "notes.md"), "omega beta\nsecond line\nalpha remains\n");
      expect(await verifySafely(dir, task("seeded-edit"), "")).toBe(false);
    });
  });

  test("task ids are unique", () => {
    expect(new Set(TASKS.map(t => t.id)).size).toBe(TASKS.length);
  });
});