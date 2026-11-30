// No local server: all HTTP requests are fulfilled from the built static folder.
import {createRequire} from 'node:module';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname,join} from 'node:path';
import assert from 'node:assert/strict';
import {build} from './shared/links.ts';
const require = createRequire(new URL('../../apps/key-office/package.json',import.meta.url));
const {chromium} = require('playwright');
const cached = join(process.env.HOME,'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');
const browser = await chromium.launch({headless:true,executablePath:process.env.KEY_CHROMIUM_EXECUTABLE || (existsSync(cached)?cached:undefined),args:['--single-process','--no-zygote','--disable-background-networking','--no-proxy-server']});
const dist = process.env.KEY_CITE_OUT_DIR || '/tmp/a3-cite-dist';
const csp = readFileSync(resolve(dist,'_headers'),'utf8').split('\n').find(s=>s.trim().startsWith('Content-Security-Policy:')).trim().slice('Content-Security-Policy:'.length).trim();
const href = build('https://cite.example',{publicId:'doi:10.1000/182',keyId:'source-1',workspaceId:'workspace-1',metadata:{title:'The sources behind a shared idea',author:[{family:'Narang',given:'Priya'},{family:'Palma',given:'Leo'}],issued:{'date-parts':[[2026]]},'container-title':'Journal of Research Practice',volume:'14',issue:'2',page:'41–58',URL:'https://publisher.example/article'}});
const errors = [], unexpected = [];
async function context(options={}) {
  const c = await browser.newContext(options);
  await c.route('**/*',route=> {
    const u = new URL(route.request().url());
    if (u.origin !== 'https://cite.example') { unexpected.push(u.href); return route.abort(); }
    const name = u.pathname.startsWith('/r/') || u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    const file = resolve(dist,name);
    if (!file.startsWith(resolve(dist)+'/') || !existsSync(file)) return route.abort();
    return route.fulfill({status:200,headers:extname(file) === '.html' ? {'Content-Security-Policy':csp} : {},contentType:({'.html':'text/html','.css':'text/css','.js':'text/javascript'})[extname(file)],body:readFileSync(file)});
  });
  return c;
}
try {
  const c = await context({viewport:{width:1120,height:950}}), page = await c.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copiedReference=value;}}}));
  for (const theme of ['light','dark']) {
    await page.emulateMedia({colorScheme:theme});
    await page.setViewportSize({width:1120,height:950});
    await page.goto(href);
    await page.locator('#work:not([hidden])').waitFor();
    assert.equal(await page.locator('h1').textContent(),'The sources behind a shared idea');
    assert.match(await page.locator('#open').getAttribute('href'),/^key:\/\/cite\/doi%3A/);
    assert.equal(await page.locator('#links a').count(),2);
    await page.waitForFunction(()=>document.querySelector('iframe')?.src.startsWith('key://cite/'));
    await page.screenshot({path:`/tmp/a3-cite-${theme}.png`,fullPage:true});
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Skip to reference');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'reference');
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:`/tmp/a3-cite-${theme}-mobile.png`,fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    await page.getByRole('button',{name:'Copy reference'}).click();
    assert.match(await page.evaluate(()=>window.__copiedReference),/Narang, Priya/);
    assert.equal(await page.locator('#status').textContent(),'Reference copied.');
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
    await page.getByRole('button',{name:'Copy reference'}).click();
    assert.equal(await page.locator('#status').textContent(),'Select and copy the reference text below.');
    await page.goto('https://cite.example/r/-?k=a&w=b&m=invalid');
    assert.match(await page.locator('h1').textContent(),/could not be read/);
    const malicious = build('https://cite.example',{publicId:'url:javascript:alert(1)',keyId:'s',workspaceId:'w',metadata:{title:'<img src=x onerror=alert(1)>',URL:'javascript:alert(1)'}});
    await page.goto(malicious); await page.locator('#work:not([hidden])').waitFor();
    assert.equal(await page.locator('#title img').count(),0); assert.equal(await page.locator('#links a').count(),0);
    await page.goto('https://cite.example/about.html'); assert.equal(await page.locator('h1').textContent(),'One link, back to the source.');

  }
  const p = page; const cdp = await c.newCDPSession(page); await cdp.send('Emulation.setScriptExecutionDisabled',{value:true});
  await p.goto(href); assert.equal(await p.locator('noscript h2').textContent(),'Read this link without JavaScript');
  assert.equal(await p.locator('noscript a').count(),4);
  await p.screenshot({path:'/tmp/a3-cite-no-js.png',fullPage:true}); await c.close();
  assert.deepEqual(errors,[]); assert.deepEqual(unexpected,[]);
  console.log('Passed light/dark/mobile/no-JS specimens, safe rendering, fallback and keyboard assertions.');
} finally { await browser.close(); }
