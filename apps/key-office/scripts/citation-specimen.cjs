const {launchBrowser,serveStatic,shot}=require('./specimen-harness.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
async function main(){
  const browser=await launchBrowser();
  try {
    const page=await browser.newPage({viewport:{width:1000,height:720}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await serveStatic(page,'/tmp/a3-citation-offer-dist');
    for(const theme of ['light','dark']){
      await page.setViewportSize({width:1000,height:720});
      await page.goto(`https://specimen.test/citation-specimen.html?theme=${theme}`);
      await page.getByRole('dialog',{name:'Add cited source'}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Add to library'}).isEnabled(),true);
      await page.screenshot({path:shot("citation-offer",theme)});
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:shot("citation-offer-mobile",theme)});
      await page.getByRole('button',{name:'Add to library'}).focus();await page.keyboard.press('Enter');
      assert.equal(await page.getByRole('status').textContent(),'Added to library');
    }
    assert.deepEqual(errors,[]);console.log('Passed citation offer light/dark/mobile specimens and keyboard activation.');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exit(1);});
