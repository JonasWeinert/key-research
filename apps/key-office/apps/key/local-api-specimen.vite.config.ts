import { mergeConfig } from "vite";
import { resolve } from "node:path";
import base from "./action-specimen.vite.config";
import { PACKAGE_ALIASES } from "./package-dedupe";
// Settings › Local API (plugins/org.key.api/specimen), for scripts/local-api-specimen.cjs.
const specimen = resolve(__dirname, "../../../../plugins/org.key.api/specimen");
export default mergeConfig(base, {
  root: specimen,
  // The package sits outside this one: its bare imports resolve here.
  resolve: { alias: PACKAGE_ALIASES },
  build: { rollupOptions: { input: resolve(specimen, "local-api-specimen.html") } },
});
