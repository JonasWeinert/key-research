import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdir,copyFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const require = createRequire(new URL('../../apps/key-office/package.json',import.meta.url));
const {build} = require('esbuild');
const root = fileURLToPath(new URL('.',import.meta.url));
const out = process.env.KEY_CITE_OUT_DIR || resolve(root,'dist');
await mkdir(out,{recursive:true});
for (const name of ['index.html','about.html','style.css','_headers']) await copyFile(resolve(root,name),resolve(out,name));
// Key Cite for Word's ribbon pictures: Word for Mac loads them over HTTPS only (manifest.xml).
const ribbon = resolve(root,'../../integrations/word-key-cite/src/ribbon');
await mkdir(resolve(out,'addin/word'),{recursive:true});
for (const name of (await readdir(ribbon)).filter((n)=>n.endsWith('.png'))) await copyFile(resolve(ribbon,name),resolve(out,'addin/word',name));
await build({entryPoints:[resolve(root,'page.ts')],bundle:true,format:'esm',target:'es2022',minify:true,outfile:resolve(out,'page.js')});
console.log(`Built citation assets in ${out}`);
