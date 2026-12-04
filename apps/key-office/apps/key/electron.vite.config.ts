import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { DEDUPE } from "./package-dedupe";
import { packageFilesIndex } from "./package-files-plugin";
import { entryIsolation } from "./entry-isolation-plugin";
import { cssBuckets } from "./css-buckets-plugin";
export default defineConfig({
  // Plugin packages' main/ (plugins/<id>) sit outside this package: their bare imports resolve here.
  main: { build: { externalizeDeps: false }, resolve: { dedupe: DEDUPE } },
  preload: {
    build: {
      externalizeDeps: false,
      // web-signin runs in browser pages (session.registerPreloadScript in main/browser/sign-in.ts).
      rollupOptions: { input: { index: resolve(__dirname, "src/preload/index.ts"), "web-signin": resolve(__dirname, "src/preload/web-signin.ts"), "test-clipboard": resolve(__dirname, "src/preload/test-clipboard.ts"), "plugin-pool": resolve(__dirname, "src/preload/plugin-pool.ts"), "plugin-webview": resolve(__dirname, "src/preload/plugin-webview.ts") } },
    },
  },
  renderer: {
    // Settings › Plugins counts each package's source files (package-files-plugin.ts).
    plugins: [react(), packageFilesIndex(), entryIsolation()],
    // Rules ending in an :is() list are written out so each files under its own class
    // (css-buckets-plugin.ts): every element no longer tests them on every style pass.
    css: { postcss: { plugins: [cssBuckets()] } },
    resolve: {
      dedupe: DEDUPE,
      alias: {
        "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader"),
        // The DOCX editor's UI (plugins/org.key.office/ui/docx-ui), from source, on the app's own
        // React (`dedupe` above).
        "@key/docx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/docx-ui/src"),
        // The office editors' shared frame and the PPTX editor (apps/key-office/packages).
        "@key/office-kit": resolve(__dirname, "../../../../plugins/org.key.office/ui/office-kit/src"),
        "@key/pptx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/pptx-ui/src"),
        "@tauri-apps/api/core": resolve(
          __dirname,
          "src/renderer/tauri-shim.ts",
        ),
        "@tauri-apps/api/event": resolve(
          __dirname,
          "src/renderer/events-shim.ts",
        ),
      },
    },
    // Plugin packages' ui/ (plugins/<id>) sit outside this package.
    server: { port: 5199, fs: { allow: [resolve(__dirname, "../../..")] } },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/renderer/index.html"),
          pdf: resolve(__dirname, "src/renderer/pdf.html"),
          launcher: resolve(__dirname, "src/renderer/launcher.html"),
          designSystem: resolve(__dirname,"src/renderer/design-system.html"),
        },
      },
    },
  },
});
