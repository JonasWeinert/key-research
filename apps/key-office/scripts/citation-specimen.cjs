const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
async function main(){
  const cached=path.join(process.env.HOME,'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');
  const browser=await chromium.launch({headless:true,executablePath:process.env.KEY_CHROMIUM_EXECUTABLE||(fs.existsSync(cached)?cached:undefined),args:['--single-process','--no-zygote','--disable-background-networking','--no-proxy-server']});
  try {
    const page=await browser.newPage({viewport:{width:1000,height:720}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());if(u.hostname!=='specimen.test')return route.abort();
      const file=path.resolve('/tmp/a3-citation-offer-dist',u.pathname.slice(1));
      if(!file.startsWith('/tmp/a3-citation-offer-dist/')||!fs.existsSync(file))return route.abort();
      return route.fulfill({status:200,contentType:({'.html':'text/html','.css':'text/css','.js':'text/javascript'})[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
    });
    for(const theme of ['light','dark']){
      await page.setViewportSize({width:1000,height:720});
      await page.goto(`https://specimen.test/citation-specimen.html?theme=${theme}`);
      await page.getByRole('dialog',{name:'Add cited source'}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Add to library'}).isEnabled(),true);
      await page.screenshot({path:`/tmp/a3-citation-offer-${theme}.png`});
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:`/tmp/a3-citation-offer-${theme}-mobile.png`});
      await page.getByRole('button',{name:'Add to library'}).focus();await page.keyboard.press('Enter');
      assert.equal(await page.getByRole('status').textContent(),'Added to library');
    }
    assert.deepEqual(errors,[]);console.log('Passed citation offer light/dark/mobile specimens and keyboard activation.');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exit(1);});
