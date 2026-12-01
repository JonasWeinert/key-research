import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
// Settings › Local API (plugins/org.key.api/specimen), for scripts/local-api-specimen.cjs.
const specimen = resolve(__dirname, "../../../../plugins/org.key.api/specimen");
export default mergeConfig(base, {
  root: specimen,
  // The package sits outside this one: its bare imports resolve here.
  resolve: { alias: { react: resolve(__dirname, "../../node_modules/react"), "react-dom": resolve(__dirname, "../../node_modules/react-dom"), "@tanstack/react-virtual": resolve(__dirname, "../../node_modules/@tanstack/react-virtual"), "@key/design-system": resolve(__dirname, "../../packages/design-system/src"), "pdfjs-dist": resolve(__dirname, "node_modules/pdfjs-dist") } },
  build: { rollupOptions: { input: resolve(specimen, "local-api-specimen.html") } },
});
