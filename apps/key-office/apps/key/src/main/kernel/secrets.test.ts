// kernel.secrets: the kernel keeps the keys; main's older store is moved into it once.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { KernelSecretStore, SecretStore } from "../secrets";
import { KernelClient } from "./client";
import { kernelTestExecutable, repository } from "./test-paths";

const dir = mkdtempSync(join(tmpdir(), "key-kernel-secrets-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("kernel.secrets", () => {
  it("moves the old store's keys into the kernel, then removes the old files", async () => {
    const userData = join(dir, "user"), kernelDir = join(userData, "kernel");
    const old = new SecretStore({ dir: userData, backend: "local", reason: "tests" });
    await old.load();
    await old.set("service:openalex", "oa-key-9876");
    await old.set("ai:openai", "sk-abc-1234");
    const client = new KernelClient({ executable: kernelTestExecutable(), dataDir: kernelDir, plugins: join(repository, "plugins/first-party"), secretsDir: kernelDir, secretsBackend: "local" });
    try {
      const legacy = new SecretStore({ dir: userData, backend: "local", reason: "tests" });
      const store = new KernelSecretStore(() => client, { reason: "tests", legacy, legacyDir: userData });
      const state = await store.load();
      expect(state).toMatchObject({ backend: "local", locked: false });
      expect(store.get("service:openalex")).toBe("oa-key-9876");
      expect(store.info("ai:openai")).toMatchObject({ set: true, hint: "1234" });
      expect(existsSync(join(userData, "secrets.json"))).toBe(false);
      expect(existsSync(join(userData, "secrets.key"))).toBe(false);
      const sealed = await readFile(join(kernelDir, "secrets.json"), "utf8");
      expect(sealed).not.toContain("oa-key");
      // Changes go to the kernel and are heard.
      const heard: string[] = [];
      store.onChange((name) => heard.push(name));
      await store.set("ai:openai", "sk-new-5555");
      await store.delete("service:openalex");
      expect(heard).toEqual(["ai:openai", "service:openalex"]);
      expect((await client.secrets.list()).map((s) => [s.name, s.hint])).toEqual([["ai:openai", "5555"]]);
      expect((await client.audit(undefined, 50)).entries.some((e) => e.kind === "secret" && e.subject === "ai:openai" && e.outcome === "set")).toBe(true);
    } finally { await client.shutdown(); }
  });
});
