import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// The office kit from source, as in Key's builds.
export default defineConfig({
  resolve: { alias: [{ find: /^@key\/office-kit$/, replacement: resolve(__dirname, "../office-kit/src/index.ts") }, { find: /^@key\/office-kit\/(.*)$/, replacement: resolve(__dirname, "../office-kit/src/$1") }] },
});
