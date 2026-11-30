import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
const output = process.env.KEY_EXTENSION_FIXTURES || '/tmp/key-extension-fixtures';
await mkdir(output, { recursive: true });
await build({ entryPoints: [new URL('fixtures/overleaf-fixture.mjs', import.meta.url).pathname, new URL('fixtures/docs-fixture.mjs', import.meta.url).pathname, new URL('fixtures/generic-fixture.mjs', import.meta.url).pathname], outdir: output, bundle: true, format: 'esm', platform: 'browser', target: 'es2022' });
await copyFile(new URL('fixtures/overleaf.html', import.meta.url), `${output}/overleaf.html`);
await copyFile(new URL('fixtures/google-docs.html', import.meta.url), `${output}/google-docs.html`);
await copyFile(new URL('fixtures/generic-editors.html', import.meta.url), `${output}/generic-editors.html`);
console.log(`Built generic editors, Overleaf CM6 and Docs input fixtures in ${output}`);
