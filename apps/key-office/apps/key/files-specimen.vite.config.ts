import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
export default defineConfig({
  root: resolve(__dirname,"src/renderer"), base:"./", plugins:[react()],
  build:{outDir:"/tmp/key-a2-files-specimen",emptyOutDir:true,rollupOptions:{input:resolve(__dirname,"src/renderer/files-specimen.html")}},
});
