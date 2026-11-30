import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
// The plugin runtime's end-to-end page (scripts/plugin-runtime/build-harness.mjs).
export default mergeConfig(base, { build: { outDir: resolve(__dirname, "out/plugin-harness"), emptyOutDir: true, rollupOptions: { input: resolve(__dirname, "src/renderer/plugin-ui/harness.html") } } });
