import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
export default defineConfig({ root: __dirname, base: "./", plugins: [react()], resolve: { dedupe: ["react", "react-dom"] }, build: { assetsInlineLimit: 0, rollupOptions: { input: resolve(__dirname, "media-specimen.html") } } });
