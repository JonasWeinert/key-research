// Dev harness: `npm run dev` in packages/key-docx-ui. Loads Key's tokens and design system from
// the Key repo (KEY_REPO, default /Users/jonas/Documents/GitHub/GPUIPDF) and starts
// key-docx-host --dev-ws (or connects to KEY_DOCX_WS), see dev/README.md.
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { hostPlugin } from "./host-plugin";

const here = dirname(fileURLToPath(import.meta.url));
const keyRepo = process.env.KEY_REPO ?? "/Users/jonas/Documents/GitHub/GPUIPDF";
const keyOffice = resolve(keyRepo, "apps/key-office");
const designSystem = resolve(keyOffice, "packages/design-system/src");
const nativeCss = resolve(keyOffice, "apps/key/src/renderer/native.css");
if (!existsSync(nativeCss)) console.warn(`[key-docx dev] Key's native.css not found at ${nativeCss}; set KEY_REPO`);

export default defineConfig({
  root: here,
  plugins: [react(), hostPlugin()],
  resolve: {
    alias: [
      { find: "@key/native.css", replacement: nativeCss },
      { find: /^@key\/design-system\/(.*)$/, replacement: `${designSystem}/$1` },
      { find: /^@key\/design-system$/, replacement: `${designSystem}/index.tsx` },
    ],
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: Number(process.env.PORT ?? 5199),
    fs: { allow: [resolve(here, ".."), keyRepo] },
  },
  optimizeDeps: { exclude: ["@key/design-system"] },
});
