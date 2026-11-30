// org.key.review in main. Review v2 (docs/program/review-v2.md) runs everything in the package's
// crate: screening, risk of bias, analyses (Key's engine, and the user's R and Python through
// the crate's confined process runner), outputs. Main has no part yet; v1's AI suggestions,
// AI extraction and full-text bytes return with the UI pass (tracker.md, "Review v2"). Started
// and stopped by the kernel with the plugin (main/app-plugins.ts).
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";

const plugin: MainPlugin = {
  id: "org.key.review",
  async activate() {
    return { stop: async () => {} };
  },
};
export default plugin;
