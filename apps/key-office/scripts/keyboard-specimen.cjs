// Static request fulfilment: no server, socket, Electron, user profile or visible browser.
const { launchBrowser, serveStatic } = require('./specimen-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
async function main() {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', e => { errors.push(e.message); console.error('Page error:', e.message); });
    await serveStatic(page, '/tmp/keyboard-specimen-dist');
    for (const theme of ['light', 'dark']) {
      await page.goto(`https://specimen.test/keyboard-specimen.html?theme=${theme}`);
      await page.evaluate(() => localStorage.clear()); await page.reload();
      await page.getByRole('button', { name: 'Remap Search everything', exact: true }).waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `/tmp/keyboard-specimen-${theme}-settings.png` });
      const search = page.getByRole('searchbox', { name: 'Search shortcuts' });
      await search.fill('Search everything');
      assert.equal(await page.locator('.kx-keyboard-row').count(), 1);
      await page.getByRole('button', { name: 'Remap Search everything', exact: true }).click();
      await page.keyboard.press('Meta+Alt+f');
      assert.equal(await page.getByRole('button', { name: 'Remap Search everything', exact: true }).textContent(), '⌘⌥F');
      await search.fill('');
      await page.getByText('Edit JSON keymap', { exact: true }).click();
      await page.getByRole('textbox', { name: 'JSON keymap' }).fill('{');
      await page.getByRole('button', { name: 'Apply keymap' }).click();
      assert.match(await page.getByRole('alert').textContent(), /not valid JSON/);
      await page.getByRole('textbox', { name: 'JSON keymap' }).fill('{"search":["Mod+k"]}');
      await page.getByRole('button', { name: 'Apply keymap' }).click();
      await page.getByText('Conflicting shortcuts', { exact: true }).waitFor();
      await page.getByRole('searchbox', { name: 'Search shortcuts' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `/tmp/keyboard-specimen-${theme}-conflicts.png` });
      await page.getByRole('button', { name: 'Reset all shortcuts' }).click();
      assert.equal(await page.getByText('Conflicting shortcuts', { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Disable Search everything', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Remap Search everything', exact: true }).textContent(), 'Unassigned');
      await page.getByRole('button', { name: 'Reset Search everything', exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Remap Search everything', exact: true }).textContent(), '⌘⇧F');
      await page.getByRole('button', { name: 'Remap Search everything', exact: true }).click(); await page.keyboard.press('Meta+Alt+f');
      await page.getByRole('checkbox', { name: 'Use Vim navigation' }).check();
      await page.reload();
      assert.equal(await page.getByRole('checkbox', { name: 'Use Vim navigation' }).isChecked(), true);
      assert.equal(await page.getByRole('button', { name: 'Remap Search everything', exact: true }).textContent(), '⌘⌥F');
      await page.getByRole('button', { name: 'Navigation', exact: true }).click();
      const table = page.getByRole('listbox', { name: 'Keyboard test rows' }); await table.focus();
      await page.keyboard.press('j'); assert.equal(await page.getByLabel('Selected row').textContent(), 'row-2');
      await page.keyboard.press('2'); await page.keyboard.press('j'); assert.equal(await page.getByLabel('Selected row').textContent(), 'row-4');
      await page.keyboard.press('g'); await page.keyboard.press('g'); assert.equal(await page.getByLabel('Selected row').textContent(), 'row-1');
      await page.keyboard.press('G'); assert.equal(await page.getByLabel('Selected row').textContent(), 'row-100');
      await page.getByRole('option').filter({ hasText: 'Research project 100' }).waitFor();
      const outline = await table.evaluate(el => getComputedStyle(el).outlineStyle); assert.notEqual(outline, 'none');
      await page.screenshot({ path: `/tmp/keyboard-specimen-${theme}-navigation.png` });
      await page.getByRole('textbox', { name: 'Protected text input' }).fill('jj');
      assert.equal(await page.getByLabel('Selected row').textContent(), 'row-100');
      await table.focus();
      await page.keyboard.press('Meta+Shift+f'); assert.equal(await page.getByLabel('Command result').textContent(), 'Ready');
      await page.keyboard.press('Meta+Alt+f'); assert.equal(await page.getByLabel('Command result').textContent(), 'Search command ran');
      const before = await page.locator('header').boundingBox();
      await page.keyboard.down('Meta'); await page.waitForTimeout(600);
      assert.ok(await page.locator('.kx-shortcut-hints kbd').count());
      assert.deepEqual(await page.locator('header').boundingBox(), before);
      await page.screenshot({ path: `/tmp/keyboard-specimen-${theme}-hints.png` });
      await page.keyboard.up('Meta'); assert.equal(await page.locator('.kx-shortcut-hints').count(), 0);
      await page.keyboard.press('Meta+k');
      await page.getByRole('dialog', { name: 'Commands', exact: true }).waitFor();
      assert.ok((await page.locator('.kx-palette-kbd').allTextContents()).includes('⌘⌥F'));
      await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.key-global-drawer')).opacity) > .99);
      await page.screenshot({ path: `/tmp/keyboard-specimen-${theme}-palette.png` });
      await page.keyboard.press('Escape');
      console.log(`${theme}: remap, disable, reset, JSON errors/conflicts, persisted settings, Vim/focus, hints and palette passed`);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
