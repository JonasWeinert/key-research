// Builds Key Cite for Word into dist/word-key-cite/: the task pane Key's local API serves
// (/addins/word-key-cite/…), built with Key's own editor parts (office-kit's Citations and Check
// References panes, convert dialog and citation controller; Key's tokens and design system; the
// app's React, as org.key.office's DOCX harness loads them, apps/key-office/apps/key/
// docx-dev.vite.config.ts), and manifest.xml, which Key writes into Word's sideload folder with
// its own address. Icons: Key's app icon, resized (macOS sips), and the ribbon's
// buttons (src/ribbon, from scripts/ribbon-icons.mjs).
//   node integrations/word-key-cite/build.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist", "word-key-cite");
const keyRepo = resolve(root, "../..");
const keyOffice = resolve(keyRepo, "apps/key-office");
const icon = join(keyOffice, "apps/key/build/icon.png");
const designSystem = resolve(keyOffice, "packages/design-system/src");
const officeKit = resolve(keyRepo, "plugins/org.key.office/ui/office-kit/src");

execFileSync(process.execPath, ["--check", join(src, "key-cite-core.js")], { stdio: "inherit" });
const manifest = readFileSync(join(src, "manifest.xml"), "utf8");
const version = manifest.match(/<Version>([\d.]+)<\/Version>/)?.[1];
if (!version || !/<Id>[0-9a-f-]{36}<\/Id>/.test(manifest) || !manifest.includes("{{ORIGIN}}/addins/word-key-cite/taskpane.html"))
  throw new Error("manifest.xml needs an Id, a Version and the {{ORIGIN}} task pane address");
// The ribbon's pictures come from the citation site (sites/cite, which serves them at /addin/word/):
// Word for Mac fetches ribbon pictures over HTTPS only, and Key's local API is plain HTTP.
const site = JSON.parse(readFileSync(resolve(keyRepo, "sites/cite/shared/config.json"), "utf8")).origin;
const pictures = [...manifest.matchAll(/<bt:Image id="[^"]+" DefaultValue="([^"]+)"/g)].map((m) => m[1]);
if (!pictures.length || pictures.some((url) => !url.startsWith(`${site}/addin/word/`) || !existsSync(join(src, "ribbon", url.slice(`${site}/addin/word/`.length)))))
  throw new Error(`manifest.xml's ribbon pictures must be ${site}/addin/word/<a file in src/ribbon>`);

// Key's workspace has vite and React (this folder has no node_modules of its own).
const workspace = createRequire(join(keyOffice, "package.json"));
const { build } = await import(pathToFileURL(workspace.resolve("vite")).href);
const react = (await import(pathToFileURL(workspace.resolve("@vitejs/plugin-react")).href)).default;
await build({
  configFile: false,
  logLevel: "warn",
  root: join(src, "pane"),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: [
      { find: "@key/native.css", replacement: resolve(keyOffice, "apps/key/src/renderer/native.css") },
      { find: /^@key\/office-kit$/, replacement: `${officeKit}/index.ts` },
      { find: /^@key\/office-kit\/(.*)$/, replacement: `${officeKit}/$1` },
      { find: /^@key\/design-system\/(.*)$/, replacement: `${designSystem}/$1` },
      { find: /^@key\/design-system$/, replacement: `${designSystem}/index.tsx` },
      { find: /^@key-reader\/(.*)$/, replacement: `${resolve(keyRepo, "plugins/org.key.pdf/ui/reader")}/$1` },
      { find: /^react$/, replacement: resolve(keyOffice, "node_modules/react") },
      { find: /^react-dom$/, replacement: resolve(keyOffice, "node_modules/react-dom") },
      { find: /^react\/(.*)$/, replacement: `${resolve(keyOffice, "node_modules/react")}/$1` },
      { find: /^react-dom\/(.*)$/, replacement: `${resolve(keyOffice, "node_modules/react-dom")}/$1` },
    ],
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: out,
    emptyOutDir: true,
    // Flat: the API serves no folders. Fonts and images go inside the CSS and scripts.
    assetsDir: "",
    assetsInlineLimit: 10_000_000,
    cssCodeSplit: false,
    sourcemap: false,
    target: "safari15",
    rollupOptions: {
      input: { taskpane: join(src, "pane", "taskpane.html") },
      output: { entryFileNames: "[name]-[hash].js", chunkFileNames: "[name]-[hash].js", assetFileNames: "[name]-[hash][extname]" },
    },
  },
});

copyFileSync(join(src, "manifest.xml"), join(out, "manifest.xml"));
for (const size of [32, 64, 80]) execFileSync("sips", ["-z", String(size), String(size), icon, "--out", join(out, `icon-${size}.png`)], { stdio: "ignore" });
// The ribbon's buttons (made by scripts/ribbon-icons.mjs from Key's icon set).
for (const png of readdirSync(join(src, "ribbon")).filter((f) => f.endsWith(".png"))) copyFileSync(join(src, "ribbon", png), join(out, png));
const files = readdirSync(out);
for (const f of files) if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(f)) throw new Error(`${f}: Key's API serves only flat file names`);
if (!files.includes("taskpane.html") || !existsSync(join(out, "manifest.xml"))) throw new Error("The build has no taskpane.html");
console.log(`Built ${out} (Key Cite for Word ${version}, ${files.length} files)`);
