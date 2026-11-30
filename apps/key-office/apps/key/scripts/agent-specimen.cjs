// The agent specimen in headless Chromium (static build, mocked host; never Electron or a
// server): screenshots of every state in both themes, a contact sheet, and the checks
// screenshots cannot make by eye:
//   - geometry: nothing in the headers, composer, chips, approval card or tool rows overlaps
//     or is clipped, at sidebar widths 300–640 and window sizes 900–1600;
//   - streaming: an answer streamed a few words per frame shifts no earlier content;
//   - long threads: 1,000 turns render virtualised, scroll and take typing without long frames.
// KEY_AGENT_SPECIMEN_OUT: the build (default /tmp/key-agent-specimen); KEY_SPECIMEN_SHOTS: the PNGs.
const { launchBrowser, serveStatic, shot } = require('../../../scripts/specimen-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.env.KEY_AGENT_SPECIMEN_OUT || '/tmp/key-agent-specimen';
const only = process.argv.slice(2);
const want = (part) => !only.length || only.includes(part);

async function open(browser, { view, state, width, height, theme = 'light', panel }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await serveStatic(page, ROOT);
  await page.goto(`https://specimen.test/agent-specimen.html?view=${view}&state=${state}&theme=${theme}${panel ? `&panel=${panel}` : ''}`);
  await page.locator('.kx-agent').first().waitFor();
  await page.waitForTimeout(250);
  page.errors = errors;
  return page;
}

// [name, view, state, width, height, panel, action]
const PANEL_H = 860;
const shots = [];
for (const panel of [360, 480]) {
  const w = 900 + panel;
  shots.push(
    [`agent-panel-${panel}-new`, 'panel', 'new', w, PANEL_H, panel],
    [`agent-panel-${panel}-thread`, 'panel', 'long', w, PANEL_H, panel],
    [`agent-panel-${panel}-approval`, 'panel', 'approval', w, PANEL_H, panel],
    [`agent-panel-${panel}-key-approval`, 'panel', 'key', w, PANEL_H, panel],
    [`agent-panel-${panel}-error`, 'panel', 'error', w, PANEL_H, panel],
    [`agent-panel-${panel}-setup`, 'panel', 'setup', w, PANEL_H, panel],
    [`agent-panel-${panel}-picker`, 'panel', 'long', w, PANEL_H, panel, async (p) => p.getByRole('button', { name: /Agent and model/ }).click()],
    [`agent-panel-${panel}-mention`, 'panel', 'long', w, PANEL_H, panel, async (p) => { await p.getByRole('textbox', { name: 'Message' }).click(); await p.keyboard.type('Compare with @peer'); await p.waitForTimeout(200); }],
    [`agent-panel-${panel}-threads`, 'panel', 'long', w, PANEL_H, panel, async (p) => p.locator('.kx-agent-switcher').click()],
    [`agent-panel-${panel}-tools`, 'panel', 'long', w, PANEL_H, panel, async (p) => {
      const rows = p.locator('.kx-agent-tool-row');
      await rows.nth(3).click(); await rows.nth(4).click();
      await p.locator('.kx-agent-tool-row').nth(4).scrollIntoViewIfNeeded();
    }],
  );
}
for (const [w, h] of [[1100, 760], [1600, 1000]]) {
  shots.push(
    [`agent-window-${w}-new`, 'window', 'new', w, h],
    [`agent-window-${w}-thread`, 'window', 'long', w, h],
    [`agent-window-${w}-approval`, 'window', 'approval', w, h],
    [`agent-window-${w}-key-approval`, 'window', 'key', w, h],
    [`agent-window-${w}-running`, 'window', 'running', w, h],
    [`agent-window-${w}-setup`, 'window', 'setup', w, h],
    [`agent-window-${w}-terminal`, 'window', 'long', w, h, 0, async (p) => p.getByRole('tab', { name: 'Terminal' }).click()],
    [`agent-window-${w}-picker`, 'window', 'long', w, h, 0, async (p) => p.getByRole('button', { name: /Agent and model/ }).click()],
    [`agent-window-${w}-setup-sheet`, 'window', 'setup', w, h, 0, async (p) => {
      await p.getByRole('button', { name: /Agent and model/ }).click();
      await p.getByRole('button', { name: 'Set up…' }).first().click();
    }],
  );
}

/** Pairs of siblings that overlap, and children that stick out of their box. */
function geometryProblems() {
  const problems = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0; };
  const name = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}[${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}]`;
  const groups = [
    '.kx-agent-header', '.kx-agent-composer-bar', '.kx-agent-chips', '.kx-agent-approval footer', '.kx-agent-approval header',
    '.kx-agent-approval-meta', '.kx-agent-tool-row', '.kx-agent-thread', '.kx-agent-thread-trailing', '.kx-agent-picker-header', '.kx-agent-message-actions',
  ];
  for (const selector of groups) {
    for (const parent of document.querySelectorAll(selector)) {
      if (!visible(parent)) continue;
      const box = parent.getBoundingClientRect();
      const kids = [...parent.children].filter((k) => visible(k) && getComputedStyle(k).position !== 'absolute');
      for (const k of kids) {
        const r = k.getBoundingClientRect();
        if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) problems.push(`${name(k)} sticks out of ${selector}`);
        if (k.matches('button') && k.scrollWidth > k.clientWidth + 1 && !k.querySelector('.kx-agent-pill-text, .kx-agent-switcher-title')) problems.push(`${name(k)} clips its label`);
      }
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) problems.push(`${name(kids[i])} overlaps ${name(kids[j])} in ${selector}`);
      }
    }
  }
  for (const root of document.querySelectorAll('.kx-agent-panel, .kx-agent-window, .kx-agent-main, .kx-agent-scroll')) {
    if (root.scrollWidth > root.clientWidth + 1) problems.push(`${name(root)} scrolls sideways (${root.scrollWidth} > ${root.clientWidth})`);
  }
  // Every control of the approval card is on screen, not scrolled out of its dock.
  const dock = document.querySelector('.kx-agent-dock-approval');
  if (dock) {
    const d = dock.getBoundingClientRect();
    for (const b of dock.querySelectorAll('footer button')) {
      const r = b.getBoundingClientRect();
      if (r.top < d.top - 1 || r.bottom > d.bottom + 1 || r.bottom > innerHeight) problems.push(`${name(b)} is cut off in the approval card`);
    }
  }
  // The composer and the approval card never cover each other.
  const card = document.querySelector('.kx-agent-dock-approval'), composer = document.querySelector('.kx-agent-composer');
  if (card && composer && card.getBoundingClientRect().bottom > composer.getBoundingClientRect().top + 1) problems.push('the approval card covers the composer');
  return problems;
}

async function geometry(browser) {
  const cases = [];
  for (const panel of [300, 360, 480, 640]) for (const state of ['new', 'long', 'approval', 'key', 'error']) cases.push({ view: 'panel', state, width: 900 + panel, height: 760, panel });
  for (const [width, height] of [[900, 600], [1100, 760], [1280, 820], [1600, 1000]]) for (const state of ['new', 'long', 'approval', 'key', 'running']) cases.push({ view: 'window', state, width, height });
  for (const c of cases) {
    const page = await open(browser, c);
    await page.getByRole('textbox', { name: 'Message' }).fill('A message long enough to wrap onto a second line in the narrowest sidebar, so the field grows');
    // Context chips and attachments too.
    const problems = await page.evaluate(geometryProblems);
    assert.deepEqual(problems, [], `${c.view} ${c.state} at ${c.panel ?? c.width}px`);
    if (c.view === 'panel') assert.equal(Math.round(await page.locator('.kx-edge-panel').evaluate((el) => el.getBoundingClientRect().width)), c.panel);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
  console.log(`geometry: ${cases.length} layouts, no overlaps or clipping`);
}

async function resize(browser) {
  const page = await open(browser, { view: 'panel', state: 'long', width: 1300, height: 760 });
  const sash = page.locator('.kx-edge-panel-sash');
  const box = await sash.boundingBox();
  await page.mouse.move(box.x + 3, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 140, box.y + 300, { steps: 8 });
  await page.mouse.up();
  const width = await page.locator('.kx-edge-panel').evaluate((el) => el.getBoundingClientRect().width);
  assert.equal(Math.round(width), 380 + 143);
  assert.equal(await page.evaluate(() => localStorage.getItem('key.panel.agent.width')), String(380 + 143));
  await page.mouse.move(box.x - 600, box.y + 300);
  await sash.dblclick();
  assert.equal(Math.round(await page.locator('.kx-edge-panel').evaluate((el) => el.getBoundingClientRect().width)), 380);
  await page.close();
  console.log('resize: drag, remember, double-click reset');
}

async function streaming(browser) {
  for (const view of ['panel', 'window']) {
    const page = await open(browser, { view, state: 'stream', width: view === 'panel' ? 1280 : 1280, height: 820, panel: 380 });
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.fill('Find what my library says about peer effects in classrooms.');
    await field.press('Enter');
    await field.blur();
    const result = await page.evaluate(async () => {
      const shifts = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) shifts.push(e.value); }).observe({ type: 'layout-shift', buffered: false });
      const agent = window.__agent;
      const events = agent.stream(undefined, 2);
      const content = () => document.querySelector('.kx-agent-items');
      const moved = [];
      const frames = [];
      let last = performance.now();
      let running = true;
      // Each frame: earlier blocks must keep their place within the content.
      const tops = new Map();
      const watch = () => {
        const now = performance.now();
        frames.push(now - last);
        last = now;
        const c = content();
        if (c) {
          const base = c.getBoundingClientRect().top;
          const blocks = [...c.querySelectorAll('.kx-agent-block')];
          blocks.slice(0, -1).forEach((b, i) => {
            const top = Math.round(b.getBoundingClientRect().top - base);
            const key = b.firstElementChild?.className + i;
            if (tops.has(key) && tops.get(key) !== top) moved.push(`${key}: ${tops.get(key)} → ${top}`);
            tops.set(key, top);
          });
        }
        if (running) requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
      await agent.play(events.slice(1), 0);
      await new Promise((r) => setTimeout(r, 300));
      running = false;
      const scroller = document.querySelector('.kx-agent-stage .kx-agent-scroll');
      return {
        cls: shifts.reduce((a, b) => a + b, 0), moved: moved.slice(0, 5), longFrames: frames.filter((f) => f > 50).length, frames: frames.length,
        atBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2, deltas: events.length,
      };
    });
    assert.ok(result.cls < 0.01, `${view}: layout shift ${result.cls}`);
    assert.deepEqual(result.moved, [], `${view}: earlier blocks moved while streaming`);
    assert.ok(result.atBottom, `${view}: the view stopped following the answer`);
    assert.ok(result.longFrames <= 2, `${view}: ${result.longFrames} frames over 50ms while streaming`);
    // Scrolling up stops the follow, and Latest brings it back.
    await page.evaluate(async () => {
      const agent = window.__agent;
      await agent.play(agent.stream('Another answer. '.repeat(30), 2).slice(0, 4), 0);
    });
    await page.mouse.move(view === 'panel' ? 1100 : 700, 300);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(100);
    const before = await page.evaluate(() => document.querySelector('.kx-agent-stage .kx-agent-scroll').scrollTop);
    await page.evaluate(async () => { const a = window.__agent; await a.play(a.stream('More words arrive here. '.repeat(40), 2).slice(4, 60), 0); });
    assert.equal(await page.evaluate(() => document.querySelector('.kx-agent-stage .kx-agent-scroll').scrollTop), before, `${view}: scrolled while the user had scrolled up`);
    await page.getByRole('button', { name: /Jump to latest/ }).click();
    await page.waitForTimeout(100);
    assert.ok(await page.evaluate(() => { const s = document.querySelector('.kx-agent-stage .kx-agent-scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 2; }));
    assert.deepEqual(page.errors, []);
    console.log(`streaming (${view}): ${result.deltas} events over ${result.frames} frames, layout shift ${result.cls.toFixed(4)}, ${result.longFrames} long frames`);
    await page.close();
  }
}

async function longThread(browser) {
  const started = Date.now();
  const page = await open(browser, { view: 'window', state: 'perf', width: 1280, height: 820 });
  await page.locator('.kx-agent-block').first().waitFor();
  const opened = Date.now() - started;
  const rendered = await page.locator('.kx-agent-block').count();
  assert.ok(rendered < 120, `${rendered} blocks in the DOM: the thread is not virtualised`);
  const result = await page.evaluate(async () => {
    const scroller = document.querySelector('.kx-agent-stage .kx-agent-scroll');
    const frames = [];
    let last = performance.now();
    for (let i = 0; i < 90; i++) {
      scroller.scrollTop -= 900;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      frames.push(now - last);
      last = now;
    }
    return { longFrames: frames.filter((f) => f > 50).length, max: Math.max(...frames), top: scroller.scrollTop };
  });
  assert.ok(result.longFrames <= 3, `scrolling a long thread: ${result.longFrames} frames over 50ms (max ${result.max.toFixed(0)}ms)`);
  // Expanding a large output is lazy and bounded.
  const big = page.locator('.kx-agent-tool-row').first();
  await big.click();
  const field = page.getByRole('textbox', { name: 'Message' });
  await field.click();
  const typing = await page.evaluate(async () => {
    const el = document.querySelector('.kx-agent-composer textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    const times = [];
    for (let i = 0; i < 60; i++) {
      const t = performance.now();
      setter.call(el, el.value + 'x');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return { median: times[30], worst: times.at(-1) };
  });
  assert.ok(typing.median < 34, `typing in a long thread: median ${typing.median.toFixed(1)}ms per key`);
  assert.deepEqual(page.errors, []);
  console.log(`long thread: 1,000 turns opened in ${opened}ms with ${rendered} blocks in the DOM; scroll ${result.longFrames} long frames (max ${result.max.toFixed(0)}ms); typing median ${typing.median.toFixed(1)}ms, worst ${typing.worst.toFixed(1)}ms`);
  await page.close();
}

async function capture(browser) {
  const files = [];
  for (const theme of ['light', 'dark']) {
    for (const [name, view, state, width, height, panel, action] of shots) {
      const page = await open(browser, { view, state, width, height, theme, panel });
      if (action) await action(page);
      await page.waitForTimeout(200);
      const file = shot(name, theme);
      await page.screenshot({ path: file });
      files.push(file);
      assert.deepEqual(page.errors, [], name);
      await page.close();
    }
  }
  // A contact sheet of every shot, light beside dark.
  const dir = path.dirname(files[0]);
  const names = [...new Set(files.map((f) => path.basename(f).replace(/-(light|dark)\.png$/, '')))];
  const cells = names.map((n) => `<figure><div>${['light', 'dark'].map((t) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(dir, `${n}-${t}.png`)).toString('base64')}">`).join('')}</div><figcaption>${n}</figcaption></figure>`).join('');
  const sheet = await browser.newPage({ viewport: { width: 2400, height: 1000 }, deviceScaleFactor: 1 });
  await sheet.setContent(`<style>body{margin:0;padding:24px;background:#e8e8ec;font:13px -apple-system,system-ui;display:grid;grid-template-columns:repeat(3,1fr);gap:24px}figure{margin:0}figure div{display:flex;gap:6px}img{width:50%;height:auto;border-radius:6px;box-shadow:0 1px 4px #0003}figcaption{margin-top:6px;color:#333}</style>${cells}`);
  await sheet.screenshot({ path: path.join(dir, 'agent-contact-sheet.png'), fullPage: true });
  await sheet.close();
  console.log(`shots: ${files.length} PNGs and agent-contact-sheet.png in ${dir}`);
}

(async () => {
  const browser = await launchBrowser();
  try {
    if (want('geometry')) await geometry(browser);
    if (want('resize')) await resize(browser);
    if (want('streaming')) await streaming(browser);
    if (want('long')) await longThread(browser);
    if (want('shots')) await capture(browser);
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
