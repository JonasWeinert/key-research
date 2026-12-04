import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
// The reader's scheduling and caching benchmark (scripts/reader-bench.cjs).
export default mergeConfig(base, { build: { rollupOptions: { input: resolve(__dirname, "src/renderer/reader-bench.html") } } });
