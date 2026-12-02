import type { Plugin } from 'vite';
import { fileURLToPath, URL } from 'node:url';

// The reader's source is org.key.pdf's (plugins/org.key.pdf/ui/reader); this app builds and tests
// it from there. Its bare imports resolve from this app's node_modules, which the source no longer
// sits above.
export const reader = fileURLToPath(new URL('../../plugins/org.key.pdf/ui/reader', import.meta.url));
const entry = fileURLToPath(new URL('./index.html', import.meta.url));

export function readerBareImports(): Plugin {
  return {
    name: 'key-reader-bare-imports',
    enforce: 'pre',
    resolveId(id, importer, options) {
      if (!importer?.startsWith(reader) || /^[./\0]/.test(id) || id.includes(':')) return null;
      return this.resolve(id, entry, { ...options, skipSelf: true });
    },
  };
}
