import { defineConfig } from 'vitest/config';
import { readerBareImports } from './reader-source';

// The reader's source and tests are org.key.pdf's (plugins/org.key.pdf/ui/reader).
export default defineConfig({
  plugins: [readerBareImports()],
  server: { fs: { allow: ['../..'] } },
  test: {
    dir: '../../plugins/org.key.pdf/ui/reader',
    include: ['**/*.test.ts', '**/*.test.tsx'],
    exclude: ['upstream-affine/**', 'node_modules/**', 'dist/**'],
    environment: 'node',
  },
});
