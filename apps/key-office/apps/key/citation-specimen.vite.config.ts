import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {resolve} from 'node:path';
export default defineConfig({
  root:resolve(__dirname,'src/renderer'),base:'./',plugins:[react()],
  resolve:{dedupe:['react','react-dom']},
  build:{rollupOptions:{input:resolve(__dirname,'src/renderer/citation-specimen.html')}},
});
