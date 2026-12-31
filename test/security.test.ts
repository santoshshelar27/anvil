import { describe, expect, test } from "bun:test";
import { forkSession, isValidSessionId, loadSessionEvents, redact } from "../src/session";
import { escapesWorkspace, subprocessEnv } from "../src/util";

describe("security hardening", () => {
  test("subprocessEnv strips known provider API keys", () => {
    const keys = [
      "ANVIL_API_KEY",
      "SPLASH_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "COHERE_API_KEY",
      "MISTRAL_API_KEY",
      "GROQ_API_KEY",
      "OPENROUTER_API_KEY",
      "TOGETHER_API_KEY",
      "HF_TOKEN",
    ];
    const saved: Record<string, string | undefined> = {};
    for (const k of keys) {
      saved[k] = process.env[k];
      process.env[k] = "test-secret";
    }
    try {
      const env = subprocessEnv();
      for (const k of keys) expect(env[k], k).toBeUndefined();
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  test("session id validation blocks path traversal", async () => {
    expect(isValidSessionId("s-20261231-120000-abcd")).toBe(true);
    expect(isValidSessionId("../secret")).toBe(false);
    expect(isValidSessionId("../../etc/passwd")).toBe(false);
    expect(isValidSessionId("a/b")).toBe(false);
    expect(await loadSessionEvents("../../etc/passwd")).toEqual([]);
    expect(await forkSession("../../etc/passwd")).toBeNull();
  });

  test("redact masks expanded token and private key shapes", () => {
    const sample = {
      gh: "github_pat_11ABCDEFG01234567890_abcdefghijklmnop",
      google: "AIzaSyD-0123456789012345678901234567890",
      hf: "hf_abcdefghijklmnopqrstuvwxyz1234",
      npm: "npm_abcdefghijklmnopqrstuvwxyz1234",
      pem: "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
      plain: "normal task- description",
    };
    const out = redact(sample);
    expect(out.gh).toBe("[redacted]");
    expect(out.google).toBe("[redacted]");
    expect(out.hf).toBe("[redacted]");
    expect(out.npm).toBe("[redacted]");
    expect(out.pem).toBe("[redacted]");
    expect(out.plain).toBe(sample.plain);
  });

  test("escapesWorkspace blocks parent traversal and nonexistent cwd fails closed", () => {
    expect(escapesWorkspace("/nonexistent/anvil-ws", "/nonexistent/anvil-ws/a.txt")).toBe(true);
    expect(escapesWorkspace("/tmp/ws", "/tmp/ws/../other/file.txt")).toBe(true);
  });
});
