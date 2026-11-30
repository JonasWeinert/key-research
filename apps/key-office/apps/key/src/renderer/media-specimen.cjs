// From apps/key-office: node apps/key/src/renderer/media-specimen.cjs
// Static files are served through Playwright interception; no listening socket.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
    const cached = path.join(process.env.HOME, 'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');
    const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_CHROMIUM_EXECUTABLE || (fs.existsSync(cached) ? cached : undefined), args: ['--single-process', '--no-zygote', '--disable-background-networking', '--no-proxy-server'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', e => { errors.push(e.message); console.error('Specimen page error:', e.message); });
        await page.route('**/*', async (route) => { const u = new URL(route.request().url()); if (u.hostname !== 'specimen.test')
            return route.abort(); const file = path.resolve('/tmp/media-specimen-dist', '.' + decodeURIComponent(u.pathname)); if (!file.startsWith('/tmp/media-specimen-dist/') || !fs.existsSync(file))
            return route.abort(); const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webm': 'video/webm' }; const body = fs.readFileSync(file), range = route.request().headers()['range']; if (range) {
            const match = /^bytes=(\d+)-(\d*)$/.exec(range);
            if (match) {
                const start = Number(match[1]), end = match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1;
                return route.fulfill({ status: 206, contentType: types[path.extname(file)] || 'application/octet-stream', headers: { 'content-range': `bytes ${start}-${end}/${body.length}`, 'accept-ranges': 'bytes' }, body: body.subarray(start, end + 1) });
            }
        } return route.fulfill({ status: 200, contentType: types[path.extname(file)] || 'application/octet-stream', headers: { 'accept-ranges': 'bytes' }, body }); });
        for (const theme of ['light', 'dark']) {
            await page.goto(`https://specimen.test/media-specimen.html?theme=${theme}`);
            const image = page.getByTestId('image'), video = page.getByTestId('video');
            await image.locator('img').evaluate(el => el.decode());
            await video.locator('video').evaluate(v => v.readyState ? v.readyState : new Promise(r => v.addEventListener('loadedmetadata', r, { once: true })));
            await page.screenshot({ fullPage: true, path: `/tmp/media-specimen-${theme}.png` });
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
            try {
                await video.locator('[data-cue="1"][aria-current="true"]').waitFor();
            }
            catch (e) {
                console.error(await video.locator('video').evaluate(v => ({ time: v.currentTime, duration: v.duration, error: v.error?.message })));
                console.error(await video.locator('.kx-media-transcript').innerHTML());
                throw e;
            }
            await video.locator('video').evaluate(async v=>{v.muted=true;await v.play();await new Promise(resolve=>v.requestVideoFrameCallback(resolve));v.pause();});
            await video.getByLabel('Playback speed').selectOption('1.5');
            assert.equal(await video.locator('video').evaluate(v => v.playbackRate), 1.5);
            await video.getByRole('button', { name: 'Annotate timestamp', exact: true }).click();
            await video.getByLabel('Annotation comment').fill('Playback observation');
            await video.getByRole('button', { name: 'Save annotation', exact: true }).click();
            await image.getByLabel('Image canvas').focus();
            await page.keyboard.press('Tab');
            await page.keyboard.press('Shift+Tab');
            assert.notEqual(await image.getByLabel('Image canvas').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await page.screenshot({ fullPage: true, path: `/tmp/media-specimen-${theme}-annotations.png` });
        }
        assert.deepEqual(errors, []);
        console.log('Light/dark media screenshots and image selection, video seeking, speed, transcript following, comments and focus assertions passed.');
    }
    finally {
        await browser.close();
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
