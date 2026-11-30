import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
export default defineConfig({
  root: resolve(__dirname,"src/renderer"), base:"./", plugins:[react()],
  // The shell's icons (the file view's banner) come from the reader package.
  resolve:{alias:{"@key-reader":resolve(__dirname,"../../../key/src")}},
  build:{outDir:"/tmp/key-a2-files-specimen",emptyOutDir:true,rollupOptions:{input:resolve(__dirname,"src/renderer/files-specimen.html")}},
});
