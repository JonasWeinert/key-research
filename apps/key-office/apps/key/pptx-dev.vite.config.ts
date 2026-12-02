// org.key.office's PPTX editor harness (plugins/org.key.office/ui/pptx-ui/dev): `npm run dev:pptx
// -w @key/electron`. Loads Key's tokens and design system from this checkout and starts
// key-office-host --dev-ws (or connects to KEY_DOCX_WS), see the harness's README.md. The config
// lives here, beside the app, because the package has no node_modules of its own.
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { hostPlugin } from "../../../../plugins/org.key.office/ui/office-kit/dev/host-plugin";

const keyRepo = resolve(__dirname, "../../../..");
const here = resolve(keyRepo, "plugins/org.key.office/ui/pptx-ui/dev");
const keyOffice = resolve(keyRepo, "apps/key-office");
const designSystem = resolve(keyOffice, "packages/design-system/src");
const officeKit = resolve(keyRepo, "plugins/org.key.office/ui/office-kit/src");
const nativeCss = resolve(keyOffice, "apps/key/src/renderer/native.css");
if (!existsSync(nativeCss)) console.warn(`[pptx-ui dev] Key's native.css not found at ${nativeCss}`);

export default defineConfig({
  root: here,
  plugins: [react(), hostPlugin()],
  resolve: {
    alias: [
      { find: "@key/native.css", replacement: nativeCss },
      { find: /^@key\/office-kit$/, replacement: `${officeKit}/index.ts` },
      { find: /^@key\/office-kit\/(.*)$/, replacement: `${officeKit}/$1` },
      { find: /^@key\/design-system\/(.*)$/, replacement: `${designSystem}/$1` },
      { find: /^@key\/design-system$/, replacement: `${designSystem}/index.tsx` },
      // The package has no node_modules: one React, the app's.
      { find: /^react$/, replacement: resolve(keyOffice, "node_modules/react") },
      { find: /^react-dom$/, replacement: resolve(keyOffice, "node_modules/react-dom") },
      { find: /^react\/(.*)$/, replacement: `${resolve(keyOffice, "node_modules/react")}/$1` },
      { find: /^react-dom\/(.*)$/, replacement: `${resolve(keyOffice, "node_modules/react-dom")}/$1` },
    ],
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: Number(process.env.PORT ?? 5198),
    fs: { allow: [keyRepo] },
  },
  optimizeDeps: { exclude: ["@key/design-system"] },
});
