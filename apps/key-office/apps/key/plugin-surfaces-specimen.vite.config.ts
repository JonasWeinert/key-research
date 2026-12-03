import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
export default mergeConfig(base, {
  // The example plugin lives outside the workspace: its imports resolve to Key's copies.
  resolve: { alias: [{ find: /^@key\/plugin-ui$/, replacement: resolve(__dirname, "../../packages/plugin-ui/src/index.ts") }] },
  build: { rollupOptions: { input: resolve(__dirname, "src/renderer/plugin-surfaces-specimen.html") } },
});
