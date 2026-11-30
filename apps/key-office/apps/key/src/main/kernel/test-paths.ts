import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
/** The repository root: the nearest folder above the working directory with plugins/first-party
 *  (jsdom test files see no file: URL for this module). */
function findRepository(): string {
  for (let dir = process.cwd(); dir !== dirname(dir); dir = dirname(dir)) if (existsSync(join(dir, "plugins/first-party"))) return dir;
  throw new Error(`plugins/first-party not found above ${process.cwd()}`);
}
export const repository = findRepository();
export const kernelTestExecutable = () => process.env.KEY_KERNEL_EXECUTABLE ?? join(process.env.CARGO_TARGET_DIR ?? join(repository, "target"), "debug/key-kernel-host");
