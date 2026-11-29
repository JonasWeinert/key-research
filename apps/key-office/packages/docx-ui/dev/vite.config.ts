// Dev harness: `npm run dev -w @key/docx-ui` in apps/key-office. Loads Key's tokens and design
// system from this checkout and starts key-office-host --dev-ws (or connects to KEY_DOCX_WS), see
// dev/README.md.
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { hostPlugin } from "../../office-kit/dev/host-plugin";

const here = dirname(fileURLToPath(import.meta.url));
// apps/key-office/packages/docx-ui/dev → the repository root.
const keyRepo = resolve(here, "../../../../..");
const keyOffice = resolve(keyRepo, "apps/key-office");
const designSystem = resolve(keyOffice, "packages/design-system/src");
const officeKit = resolve(keyOffice, "packages/office-kit/src");
const nativeCss = resolve(keyOffice, "apps/key/src/renderer/native.css");
if (!existsSync(nativeCss)) console.warn(`[docx-ui dev] Key's native.css not found at ${nativeCss}`);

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
    ],
    dedupe: ["react", "react-dom"],
  },
  server: {
    port: Number(process.env.PORT ?? 5199),
    fs: { allow: [keyRepo] },
  },
  optimizeDeps: { exclude: ["@key/design-system"] },
});
