// Vitest setup: each test file gets its own kernel process (started on first use) over Key's
// first-party manifests, with a private data folder, as main's process kernel.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { KernelClient, useKernel } from "./client";
import { kernelTestExecutable, repository } from "./test-paths";

const dataDir = mkdtempSync(join(tmpdir(), "key-kernel-test-"));
const client = new KernelClient({ executable: kernelTestExecutable(), dataDir, plugins: join(repository, "plugins/first-party"), secretsDir: dataDir, secretsBackend: "local", osPlatform: "fake" });
useKernel(client);
afterAll(async () => {
  await client.shutdown();
  rmSync(dataDir, { recursive: true, force: true });
});
