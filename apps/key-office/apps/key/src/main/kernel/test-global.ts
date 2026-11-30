// Vitest global setup: builds key-kernel-host once, so every test file decides through the
// real kernel (main/kernel/test-setup.ts). Skipped when KEY_KERNEL_EXECUTABLE names one.
import { execFileSync } from "node:child_process";
import { kernelTestExecutable, repository } from "./test-paths";

export default function setup(): void {
  if (process.env.KEY_KERNEL_EXECUTABLE) return;
  execFileSync("cargo", ["build", "--quiet", "--manifest-path", "crates/key-kernel/Cargo.toml", "--bin", "key-kernel-host"], {
    cwd: repository, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? `${repository}/target` },
  });
  process.env.KEY_KERNEL_EXECUTABLE = kernelTestExecutable();
}
