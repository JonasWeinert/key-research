import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
export default mergeConfig(base, { build: { rollupOptions: { input: resolve(__dirname, "src/renderer/plugin-activity-specimen.html") } } });
