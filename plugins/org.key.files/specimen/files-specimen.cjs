// Static file:// fixture only. Never starts Electron, a server, or a visible browser.
const { launchBrowser, serveStatic, shot } = require('../../../apps/key-office/scripts/specimen-harness.cjs');
const { mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const shots = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'; await mkdir(shots, { recursive: true });
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 960 } });
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await serveStatic(page, '/tmp/key-a2-files-specimen');
      await page.goto(`https://specimen.test/files-specimen.html?theme=${theme}`);
      const editor = page.getByRole('textbox', { name: 'analysis.ts text editor' }); await editor.waitFor();
      await page.getByRole('button', { name: 'File tab', exact: true }).click();
      await page.locator('.kx-linked-file[data-layout="editor"] .cm-editor').waitFor();
      assert.equal(await page.locator('.kx-linked-file-name').innerText(), 'analysis.ts');
      await page.locator('.kx-files-specimen-tab').screenshot({ path: shot('file-tab', theme) });
      await page.getByRole('button', { name: 'Source editor', exact: true }).click();
      await editor.waitFor();
      await page.screenshot({ path: shot("file-typescript", theme) });
      await page.getByRole('button', { name: 'Wrap lines', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Wrap lines', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: 'Find and replace', exact: true }).click();
      await page.locator('.cm-search input[name="search"]').fill('Connected files');
      await page.locator('.cm-search input[name="replace"]').fill('Replaced title');
      await page.locator('.cm-search button[name="replaceAll"]').click();
      await page.waitForFunction(() => window.fileSpecimen.saved.some(text => text.includes('Replaced title')));
      await page.screenshot({ path: shot("file-search", theme) });
      await page.getByRole('button', { name: 'Simulate external edit', exact: true }).click();
      await editor.click(); await page.keyboard.insertText('unsaved');
      await page.getByRole('alert').waitFor();
      assert.match(await page.getByRole('alert').innerText(), /changed in another app/);
      await page.screenshot({ path: shot("file-conflict", theme) });
      for (const language of ['python', 'r', 'julia', 'markdown', 'yaml']) {
        await page.getByLabel('Specimen language').selectOption(language);
        await page.locator('.cm-editor').waitFor();
        await page.screenshot({ path: shot(`file-${language}`, theme), fullPage: true });
      }
      await page.getByLabel('Specimen language').selectOption('python');
      await page.locator('.kx-run-control').waitFor();
      await page.getByLabel('Run environment').selectOption('system');
      await page.locator('.kx-run-control').screenshot({ path: shot('run-chooser', theme) });
      await page.getByRole('button', { name: 'Run file', exact: true }).click();
      await page.locator('.kx-connected-text .kx-terminal [role="status"]').filter({ hasText: 'Exited with status 0' }).waitFor();
      await page.locator(".kx-connected-text .kx-terminal").screenshot({ path: shot("run-exit", theme) });
      await page.getByTestId('folder-terminal').screenshot({ path: shot("terminal", theme) });
      await page.getByRole('button', { name: 'CSV file', exact: true }).click();
      await page.getByRole('button', { name: 'Table', exact: true }).click();
      await page.getByRole('table', { name: 'Delimited file preview' }).waitFor();
      assert.match(await page.getByRole('table').innerText(), /Quoted, name/);
      await page.screenshot({ path: shot("csv-table", theme) });
      await page.getByRole('button', { name: '100 MB log', exact: true }).click();
      await page.getByRole('button', { name: 'Next window', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.kx-file-paging')?.textContent.includes('65,536'));
      assert.equal(await page.getByRole('textbox', { name: 'pipeline.log text editor' }).getAttribute('contenteditable'), 'false');
      await page.screenshot({ path: shot("large-file", theme) });
      await page.getByRole('button', { name: 'Previous window', exact: true }).click();
      assert.equal(errors.length, 0, errors.join('\n'));
      await page.close();
    }
    console.log(`Passed editor search/replace, wrap, guarded conflict, CSV and read-only paging in both themes. Screenshots: ${shots}`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
