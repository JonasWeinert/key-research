import{test}from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{createRequire}from'node:module';import{JSDOM}from'jsdom';
const require=createRequire(import.meta.url),citation={text:'(Doe, 2024)',href:'https://cite.test/r/-?k=s&w=w&m=e30',ids:['s'],keys:['doe2024'],workspace:{id:'w'}};
function fixture({html='<textarea>Before replace after</textarea>',url='https://editor.test/doc',refuse=false}={}){
 const dom=new JSDOM(html,{url,runScripts:'outside-only',pretendToBeVisual:true}),win=dom.window,calls=[],listeners=[];
 win.KeyCitationLinks=require('../src/citation-links.ts');Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async text=>calls.push(['clipboard',text])}});
 win.chrome={runtime:{id:'fixture',getURL:file=>`chrome-extension://fixture/${file}`,onMessage:{addListener:fn=>listeners.push(fn),removeListener(){}},sendMessage:async message=>{calls.push([message.action,message]);if(message.action==='state')return{settings:{theme:'light'}};if(message.action==='panel')return refuse?{ok:false,error:'Click the Key toolbar button to open the panel.'}:{ok:true};return{ok:true};}}};
 for(const file of ['model.js','editor.js','trigger.js','google-docs-read.js','document-api.js','content.js'])win.eval(readFileSync(new URL(`../src/${file}`,import.meta.url),'utf8'));
 const send=(message,sender={id:'fixture'})=>new Promise(resolve=>{const pending=listeners[0](message,sender,resolve);if(pending!==true)resolve(undefined);});
 return{dom,win,calls,send,close(){win.KeyBrowser.disposeContent();win.close();}};
}
test('panel commands retain the saved DOM cursor and insert without an in-page picker',async()=>{
 const f=fixture();try{const editor=f.win.document.querySelector('textarea');editor.focus();editor.setSelectionRange(7,14);editor.dispatchEvent(new f.win.InputEvent('input',{bubbles:true,inputType:'insertText'}));await new Promise(setImmediate);
 await f.send({keyCommand:'insert'});await new Promise(setImmediate);assert.equal(f.win.document.querySelector('iframe'),null);assert.ok(f.calls.some(([a])=>a==='panel'));
 const result=await f.send({keyPanel:'insert',citation,settings:{plainFormat:'latex'}});assert.equal(result.ok,true);assert.equal(editor.value,'Before \\cite{doe2024} after');
 }finally{f.close();}
});
test('inline triggers request the native panel before reporting the cursor and do not consume typing or IME',async()=>{
 const f=fixture();try{const editor=f.win.document.querySelector('textarea');editor.focus();await new Promise(setImmediate);f.calls.length=0;
 editor.value='Before @key/';editor.setSelectionRange(editor.value.length,editor.value.length);const event=new f.win.InputEvent('input',{bubbles:true,inputType:'insertText',data:'/',cancelable:true});editor.dispatchEvent(event);assert.equal(f.calls[0][0],'panel');assert.equal(event.defaultPrevented,false);assert.equal(editor.value,'Before @key/');await new Promise(setImmediate);
 const result=await f.send({keyPanel:'insert',citation,settings:{plainFormat:'latex'}});assert.equal(result.ok,true);assert.equal(editor.value,'Before \\cite{doe2024}');
 f.calls.length=0;editor.value='@key/';editor.setSelectionRange(5,5);editor.dispatchEvent(new f.win.CompositionEvent('compositionstart',{bubbles:true}));editor.dispatchEvent(new f.win.InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true,data:'/'}));assert.equal(f.calls.some(([a])=>a==='panel'),false);assert.equal(editor.value,'@key/');
 }finally{f.close();}
});
test('stale editors copy the citation and give a clear fallback without changing the page',async()=>{const f=fixture();try{const editor=f.win.document.querySelector('textarea');editor.focus();await new Promise(setImmediate);editor.value='Changed outside the input path';const result=await f.send({keyPanel:'insert',citation,settings:{plainFormat:'latex'}});assert.equal(result.fallback,true);assert.match(result.notice,/clipboard/);assert.equal(editor.value,'Changed outside the input path');assert.ok(f.calls.some(([a])=>a==='clipboard'));assert.ok(f.win.document.querySelector('[data-key-browser=notice]'));}finally{f.close();}});
test('a refused gesture gives an explicit native-toolbar next step and ordinary pages cannot insert',async()=>{const f=fixture({refuse:true});try{f.win.document.querySelector('textarea').focus();await f.send({keyCommand:'insert'});await new Promise(setImmediate);assert.ok(f.win.document.querySelector('[data-key-browser=notice]'));assert.equal(await f.send({keyPanel:'insert',citation},{id:'hostile'}),undefined);assert.equal(f.win.document.querySelector('textarea').value,'Before replace after');}finally{f.close();}});
