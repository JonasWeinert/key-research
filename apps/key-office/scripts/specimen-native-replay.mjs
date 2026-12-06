// Diagnose native-control diffs using original options-page sources. No socket, profile,
// baseline write or browser launch unless --capture is explicitly supplied.
import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import harness from './specimen-harness.cjs';
import { comparePixels, decode, NOISE } from './specimen-diff.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const prefix = 'apps/key-office/extensions/key-browser/src/';
const native = 'apps/key-office/apps/key/src/renderer/native.css';
export const replaySources = ['options.html', 'options.js', 'model.js', 'ui.css'].map(file => prefix + file).concat(native);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function tokenBlocks(css) {
  const media = css.indexOf('@media (prefers-color-scheme: dark)');
  const end = css.indexOf('\n}', media);
  if (media < 0 || end < media) throw Error('Native theme token blocks are missing');
  // Exactly the token-only stylesheet emitted by extensions/key-browser/build.mjs.
  return css.slice(0, end + 2);
}
export async function buildReplay(readSource, output) {
  await mkdir(output, { recursive: true });
  const sources = [];
  for (const file of replaySources) {
    const original = await readSource(file);
    const generated = file === native ? tokenBlocks(original) : original;
    const name = file === native ? 'tokens.css' : file.slice(prefix.length);
    await writeFile(resolve(output, name), generated);
    sources.push({ path: file, sourceSha256: digest(original), file: name, renderedSha256: digest(generated) });
  }
  return sources;
}
export async function makeReplayDirectory(output, baseline) {
  let ancestor = resolve(output);
  const missing = [];
  for (;;) {
    try {
      const destination = resolve(await realpath(ancestor), ...missing.toReversed());
      const immutable = await realpath(baseline);
      if (destination === immutable || destination.startsWith(immutable + '/')) throw Error('Replay output must be outside the immutable baseline directory');
      await mkdir(destination, { recursive: true });
      return destination;
    } catch (error) {
      if (error.code !== 'ENOENT' || dirname(ancestor) === ancestor) throw error;
      missing.push(basename(ancestor)); ancestor = dirname(ancestor);
    }
  }
}
// Runs as a read-only evaluation after the page/fonts are ready. DOM and styles are
// not altered; this supplements pixel evidence with the layout actually used.
export function nativeMetrics() {
  return {
    userAgent: navigator.userAgent, platform: navigator.platform,
    language: navigator.language, languages: [...navigator.languages],
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    devicePixelRatio, viewport: { width: innerWidth, height: innerHeight, scale: globalThis.visualViewport?.scale ?? 1 },
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    fonts: document.fonts.status,
    controls: [...document.querySelectorAll('select')].map(select => {
      const rect = select.getBoundingClientRect(), style = getComputedStyle(select);
      return {
        id: select.id, value: select.value, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        style: Object.fromEntries(['appearance', 'color-scheme', 'font-family', 'font-size', 'font-weight', 'font-stretch', 'line-height', 'letter-spacing', 'width', 'height', 'padding-left', 'padding-right', 'border-width', 'border-radius', 'color', 'background-color', 'transform'].map(key => [key, style.getPropertyValue(key)])),
      };
    }),
  };
}
export function mockChrome({ theme }) {
  // Answers as Key does when connected: the options page asks for its state and, since its
  // default-library setting, the workspaces and collections to choose from
  // (extensions/key-browser/test/options-specimen.mjs answers the same).
  const workspace = { id: 'w', name: 'Research' };
  const answers = {
    state: { paired: true, connected: true, workspace, settings: { theme, plainFormat: 'markdown', citeCommand: 'cite', floatingButton: true } },
    targets: { workspace, workspaces: [workspace], collections: [] },
  };
  globalThis.chrome = { runtime: {
    id: 'fixture', getURL: file => `https://key-extension.test/${file}`,
    sendMessage: async message => answers[message.keyUi] ?? { ok: true },
  } };
}
async function capture(browser, root, theme) {
  const context = await browser.newContext({ colorScheme: theme, viewport: { width: 800, height: 720 } });
  try {
    await context.addInitScript(mockChrome, { theme });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await harness.serveStatic(page, root, 'key-extension.test');
    await page.goto('https://key-extension.test/options.html');
    await page.getByText('Connected', { exact: true }).waitFor();
    await page.getByRole('radiogroup', { name: 'Plain text format' }).getByRole('radio', { name: 'LaTeX' }).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(nativeMetrics);
    const file = resolve(root, `extension-options-${theme}.png`);
    await page.screenshot({ path: file, fullPage: true });
    if (errors.length) throw Error(`Options page errors: ${errors.join('; ')}`);
    return { file, metrics };
  } finally { await context.close(); }
}
export async function main(args = process.argv.slice(2)) {
  if (args.some(arg => !['--capture', '--build-only'].includes(arg)) || (args.includes('--capture') && args.includes('--build-only'))) throw Error('Use --build-only (default) or --capture');
  const baseline = await realpath(process.env.KEY_BASELINES || resolve(repo, 'target/key-baselines'));
  const output = await makeReplayDirectory(process.env.KEY_NATIVE_REPLAY || '/tmp/key-native-replay', baseline);
  const manifest = JSON.parse(await readFile(resolve(baseline, 'baseline.json'), 'utf8'));
  const revision = manifest.revision;
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid baseline revision');
  const currentRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const beforeRoot = resolve(output, 'baseline-source'), afterRoot = resolve(output, 'current-source');
  const before = await buildReplay(file => execFileSync('git', ['show', `${revision}:${file}`], { cwd: repo, encoding: 'utf8' }), beforeRoot);
  const after = await buildReplay(file => readFile(resolve(repo, file), 'utf8'), afterRoot);
  const report = { revision, currentRevision, tolerance: NOISE, baseline, output, before, after,
    sameSources: before.every((source, i) => source.sourceSha256 === after[i].sourceSha256),
    status: 'built; no browser launched', comparisons: [] };
  await writeFile(resolve(output, 'replay.json'), JSON.stringify(report, null, 2) + '\n');
  if (!args.includes('--capture')) {
    console.log(`Built original options-page sources from ${revision} and the worktree; sameSources=${report.sameSources}. No browser launched. Use --capture outside the sandbox; report: ${output}/replay.json`);
    return report;
  }
  // Provenance belongs beside the replay, never in the baseline or current capture.
  const previous = process.env.KEY_SPECIMEN_SHOTS;
  process.env.KEY_SPECIMEN_SHOTS = output;
  let browser;
  try {
    browser = await harness.launchBrowser();
    for (const theme of ['light', 'dark']) {
      const [oldSource, currentSource] = [await capture(browser, beforeRoot, theme), await capture(browser, afterRoot, theme)];
      const certifiedFile = `extension-options-${theme}.png`;
      const entry = manifest.shots.find(shot => shot.file === certifiedFile);
      const certified = await readFile(resolve(baseline, certifiedFile));
      if (!entry || digest(certified) !== entry.sha256) throw Error(`Baseline was modified: ${certifiedFile}`);
      const original = decode(await readFile(oldSource.file)), current = decode(await readFile(currentSource.file));
      report.comparisons.push({ theme, oldSource, currentSource,
        replay: comparePixels(original, current),
        certifiedToBaselineSource: comparePixels(decode(certified), original),
        certifiedToCurrentSource: comparePixels(decode(certified), current) });
    }
    report.status = 'captured; diagnostic only, full specimen diff still required';
    await writeFile(resolve(output, 'replay.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(`Native-control replay captured; inspect ${output}/replay.json and both source/theme PNG pairs. This does not certify UI migrations or replace the full diff.`);
    return report;
  } finally {
    await browser?.close();
    if (previous === undefined) delete process.env.KEY_SPECIMEN_SHOTS;
    else process.env.KEY_SPECIMEN_SHOTS = previous;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
