import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
// The agent sidebar and window over a mocked window.keyAgent (scripts/agent-specimen.cjs captures it).
export default defineConfig({
  root: resolve(__dirname, "src/renderer"), base: "./", plugins: [react()],
  resolve: { alias: { "@key-reader": resolve(__dirname, "../../../key/src") } },
  build: { outDir: "/tmp/key-agent-specimen", emptyOutDir: true, rollupOptions: { input: resolve(__dirname, "src/renderer/agent-specimen.html") } },
});
