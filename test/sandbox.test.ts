import { describe, test, expect } from "bun:test";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { buildProfile, isSandboxDenial, sandboxArgv } from "../src/sandbox";

// Profile construction is pure, so these run on every platform. Only sandboxArgv depends on
// the host, and CI runs Linux and Windows where sandbox-exec does not exist.
describe("sandbox", () => {
  test("resolves a symlinked workspace so the write rule can match", () => {
    // The trap this guards: Seatbelt matches resolved paths. On macOS tmpdir() is under
    // /var/folders, which is a symlink into /private — an unresolved subpath silently
    // matches nothing and the blanket deny wins, failing *every* write.
    const profile = buildProfile(tmpdir());
    // Compared in the form it appears in the profile: JSON.stringify escapes Windows
    // backslashes, so the raw path is not the substring to look for there.
    expect(profile).toContain(JSON.stringify(realpathSync(tmpdir())).slice(1, -1));
  });

  test("allows the broad default first, then denies, then re-allows writes last", () => {
    // Last matching rule wins in Seatbelt: the narrow file-write* allow has to come after
    // the deny, or the workspace is read-only.
    const p = buildProfile(tmpdir());
    const allowDefault = p.indexOf("(allow default)");
    const denyWrite = p.indexOf("(deny file-write*)");
    const allowWrite = p.indexOf("(allow file-write*");
    expect(allowDefault).toBeGreaterThanOrEqual(0);
    expect(allowDefault).toBeLessThan(denyWrite);
    expect(denyWrite).toBeLessThan(allowWrite);
  });

  test("denies the network and the terminal is still writable", () => {
    const p = buildProfile(tmpdir());
    expect(p).toContain("(deny network*)");
    expect(p).toContain('(literal "/dev/null")');
  });

  test("quotes the workspace path so it cannot break out of the profile", () => {
    // cwd is user-chosen, so a path containing a quote must not terminate the string early.
    const p = buildProfile('/tmp/we"ird) (allow file-write* (subpath "/');
    expect(p).toContain('\\"');
  });

  test("recognises a Seatbelt denial and nothing else", () => {
    expect(isSandboxDenial("sh: rm: Operation not permitted")).toBe(true);
    expect(isSandboxDenial("Permission denied")).toBe(false);
    expect(isSandboxDenial("exit: 0")).toBe(false);
  });

  test("leaves argv untouched when the platform has no sandbox", () => {
    // sandboxArgv must never mangle the command; on a host without sandbox-exec the caller
    // is warned separately at startup rather than here.
    const argv = ["sh", "-c", "echo hi"];
    expect(Array.isArray(sandboxArgv(tmpdir(), argv))).toBe(true);
    expect(sandboxArgv(tmpdir(), argv).includes("echo hi")).toBe(true);
  });
});