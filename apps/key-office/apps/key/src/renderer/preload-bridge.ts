// The preload's bridge (`window.key`, src/preload) as the renderer reaches it: the kernel's, like the
// preload itself. Its shape is the shell's `Bridge` (library-api.ts), a type only.
import type { Bridge } from "./library-api";

export const bridge = () => (window as unknown as { key: Bridge }).key;
