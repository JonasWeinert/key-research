import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { PACKAGE_ALIASES } from "./package-dedupe";
// The connected text file, terminal and Open in (plugins/org.key.files/specimen), for its
// files-specimen.cjs.
const specimen = resolve(__dirname, "../../../../plugins/org.key.files/specimen");
export default defineConfig({
  root: specimen, base: "./", plugins: [react()],
  // The package sits outside this one: its bare imports resolve here. The shell's icons (the
  // file view's banner) come from the reader package.
  resolve: { alias: { ...PACKAGE_ALIASES, "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader") } },
  build: { outDir: "/tmp/key-a2-files-specimen", emptyOutDir: true, rollupOptions: { input: resolve(specimen, "files-specimen.html") } },
});
