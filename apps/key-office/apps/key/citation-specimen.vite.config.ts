import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
import {DEDUPE} from './package-dedupe';
export default defineConfig({
  root:resolve(__dirname,'src/renderer'),base:'./',plugins:[react()],
  resolve:{dedupe:DEDUPE},
  build:{rollupOptions:{input:resolve(__dirname,'src/renderer/citation-specimen.html')}},
});
