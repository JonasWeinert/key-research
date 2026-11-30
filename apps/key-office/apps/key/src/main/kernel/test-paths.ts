import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
export const repository = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../../../..");
export const kernelTestExecutable = () => process.env.KEY_KERNEL_EXECUTABLE ?? join(process.env.CARGO_TARGET_DIR ?? join(repository, "target"), "debug/key-kernel-host");
