import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
// The workspaces window's golden specimen (tests/golden/specimens/launcher).
export default mergeConfig(base, { build: { rollupOptions: { input: resolve(__dirname, "src/renderer/launcher-specimen.html") } } });
