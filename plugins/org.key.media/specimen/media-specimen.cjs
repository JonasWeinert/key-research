// From apps/key-office: node ../../plugins/org.key.media/specimen/media-specimen.cjs
// Static files are served through Playwright interception; no listening socket.
const { launchBrowser, serveStatic, shot } = require('../../../apps/key-office/scripts/specimen-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
    const browser = await launchBrowser();
    try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', e => { errors.push(e.message); console.error('Specimen page error:', e.message); });
        await serveStatic(page, '/tmp/media-specimen-dist');
        for (const theme of ['light', 'dark']) {
            await page.goto(`https://specimen.test/media-specimen.html?theme=${theme}`);
            const image = page.getByTestId('image'), video = page.getByTestId('video');
            await image.locator('img').evaluate(el => el.decode());
            await video.locator('video').evaluate(v => v.readyState ? v.readyState : new Promise(r => v.addEventListener('loadedmetadata', r, { once: true })));
            await image.getByRole('button', { name: 'Zoom in', exact: true }).click();
            assert.equal(await image.getByLabel('Image zoom').textContent(), '125%');
            await image.getByRole('button', { name: 'Rotate', exact: true }).click();
            assert.match(await image.locator('.kx-media-image-stage').getAttribute('style'), /rotate\(90deg\)/);
            await image.getByRole('button', { name: 'Fit', exact: true }).click();
            await image.getByRole('button', { name: 'Annotate region', exact: true }).click();
            const canvas = await image.getByLabel('Image canvas').boundingBox();
            await page.mouse.move(canvas.x + canvas.width * .35, canvas.y + canvas.height * .35);
            await page.mouse.down();
            await page.mouse.move(canvas.x + canvas.width * .6, canvas.y + canvas.height * .6);
            await page.mouse.up();
            await image.getByLabel('Annotation comment').fill('A second observation');
            await image.getByRole('button', { name: 'Save annotation', exact: true }).click();
            await image.locator('.kx-media-region').nth(1).waitFor();
            assert.equal(await image.locator('.kx-media-region').count(), 2);
            await video.locator('video').evaluate(async (v) => { await new Promise((resolve, reject) => { v.addEventListener('seeked', resolve, { once: true }); v.addEventListener('error', () => reject(new Error('Fixture seek failed')), { once: true }); v.currentTime = 5; }); v.dispatchEvent(new Event('timeupdate')); });
            await video.locator('[data-cue="2"][aria-current]').waitFor();
            await video.getByLabel('Playback speed').selectOption('1.5');
            assert.equal(await video.locator('video').evaluate(v => v.playbackRate), 1.5);
            // Drag across the filmstrip to select 0:06–0:10, then quote it into a note and save.
            await video.locator('.kx-mv-strip').scrollIntoViewIfNeeded();
            const strip = await video.locator('.kx-mv-strip').boundingBox();
            await page.mouse.move(strip.x + strip.width * 0.5, strip.y + 20);
            await page.mouse.down();
            await page.mouse.move(strip.x + strip.width * 0.65, strip.y + 20, { steps: 4 });
            await page.mouse.move(strip.x + strip.width * (10 / 12), strip.y + 20, { steps: 4 });
            await page.mouse.up();
            assert.match(await video.locator('.kx-mv-sel-label').textContent(), /^0:06–0:10/);
            await video.locator('[data-cue="4"][data-selected]').waitFor();
            await video.getByRole('button', { name: 'Quote in note' }).click();
            assert.match(await video.locator('.kx-mv-compose q').textContent(), /band narrows/);
            await video.getByLabel('Note', { exact: true }).fill('Narrowing is visible from 0:07 on.');
            await page.keyboard.press('Meta+Enter');
            await video.locator('.kx-mv-note').nth(1).waitFor();
            assert.equal(await video.locator('.kx-mv-mark').count(), 2);
            await video.locator('.kx-mv-strip canvas').first().waitFor();
            await page.waitForTimeout(600);
            await image.getByLabel('Image canvas').focus();
            await page.keyboard.press('Tab');
            await page.keyboard.press('Shift+Tab');
            assert.notEqual(await image.getByLabel('Image canvas').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await image.screenshot({ path: shot("image-viewer", theme) });
            await video.screenshot({ path: shot("video-player", theme) });
            // The image's annotations: each one's place as a tag pill (ui-audit item 9).
            await image.locator('.kx-media-annotations').screenshot({ path: shot("media-annotations", theme) });
        }
        assert.deepEqual(errors, []);
        console.log('Light/dark media screenshots and image selection, video seeking, speed, transcript following, timeline selection, quoting into a note and focus assertions passed.');
    }
    finally {
        await browser.close();
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
