import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { PACKAGE_ALIASES } from "./package-dedupe";
// The media readers (plugins/org.key.media/specimen), for its media-specimen.cjs.
const specimen = resolve(__dirname, "../../../../plugins/org.key.media/specimen");
export default defineConfig({
  root: specimen,
  base: "./",
  plugins: [react()],
  // The package sits outside this one: its bare imports resolve here.
  resolve: { alias: { ...PACKAGE_ALIASES, "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader") } },
  build: { assetsInlineLimit: 0, rollupOptions: { input: resolve(specimen, "media-specimen.html") } },
});
