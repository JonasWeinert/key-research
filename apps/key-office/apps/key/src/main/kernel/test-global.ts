// Vitest global setup: builds key-kernel-host once, so every test file decides through the
// real kernel (main/kernel/test-setup.ts), and the API contract test's Rust fixture
// (scripts/api-contract-fixture.mjs), so no test waits on a compiler. Each is skipped when its
// environment variable names a build (KEY_KERNEL_EXECUTABLE, KEY_CONTRACT_FIXTURE).
import { execFileSync } from "node:child_process";
import { kernelTestExecutable, repository } from "./test-paths";
// @ts-expect-error: a plain ESM script without types.
import { buildFixture } from "../../../../../scripts/api-contract-fixture.mjs";

export default function setup(): void {
  if (!process.env.KEY_KERNEL_EXECUTABLE) {
    execFileSync("cargo", ["build", "--quiet", "--manifest-path", "crates/key-kernel/Cargo.toml", "--bin", "key-kernel-host"], {
      cwd: repository, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? `${repository}/target` },
    });
    process.env.KEY_KERNEL_EXECUTABLE = kernelTestExecutable();
  }
  process.env.KEY_CONTRACT_FIXTURE ??= (buildFixture as () => string)();
}
