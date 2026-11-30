// Bundles each real editor into a static page for the headless adapter tests. Never starts a browser.
import { build } from 'esbuild';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const pagesDir = process.env.KEY_EDITOR_PAGES || join(tmpdir(), 'key-editor-pages');
const here = fileURLToPath(new URL('.', import.meta.url));
export async function buildPages() {
  if (!existsSync(join(here, 'node_modules/lexical'))) throw Error('Run `npm ci` in extensions/key-browser/test/editors first');
  await mkdir(pagesDir, { recursive: true });
  const entries = (await readdir(join(here, 'pages'))).filter(f => /\.(mjs|jsx)$/.test(f));
  await build({ entryPoints: entries.map(f => join(here, 'pages', f)), outdir: pagesDir, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', jsx: 'automatic', loader: { '.ttf': 'file', '.css': 'css' }, define: { 'process.env.NODE_ENV': '"development"', global: 'globalThis' }, logLevel: 'error' });
  for (const f of entries) {
    const name = f.replace(/\.(mjs|jsx)$/, ''), css = existsSync(join(pagesDir, `${name}.css`)) ? `<link rel="stylesheet" href="${name}.css">` : '';
    await writeFile(join(pagesDir, `${name}.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${name}</title>${css}<style>body{font:15px/1.5 -apple-system,sans-serif;margin:24px}#editor{min-height:160px;width:640px;height:240px;border:1px solid #ccc}#editor textarea{width:100%;height:60px}</style></head><body><div id="editor"></div><script type="module" src="${name}.js"></script></body></html>`);
  }
  return pagesDir;
}
if (import.meta.url === `file://${process.argv[1]}`) console.log(`Built editor pages in ${await buildPages()}`);
