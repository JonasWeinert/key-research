/* UI-only draft and destination state. Rust validates and applies source edits. */
(function(root) {
  const K=root.KeyBrowser ??= {};
  K.draftFields=['itemType','title','containerTitle','date','volume','issue','pages','doi','isbn','issn','pmid','pmcid','arxivId','publisher','abstract','language','edition','series','place','institution','genre','url','section','version'];
  K.saveDraft=function(raw={}) {
    const patch={};
    for(const [key,value]of Object.entries(raw?.patch??{})) {
      if(!K.draftFields.includes(key)||typeof value!=='string'||value.length>(key==='abstract'?20000:2000))throw Error('Invalid metadata draft');
      patch[key]=value;
    }
    const list=(value,max)=>{if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||v.length>500))throw Error('Invalid draft list');return [...new Set(value.map(v=>v.trim()).filter(Boolean))];};
    if(typeof (raw.note??'')!=='string'||(raw.note??'').length>10000)throw Error('Invalid draft note');
    return {patch,...(raw.authors===undefined?{}:{authors:list(raw.authors,200)}),...(raw.editors===undefined?{}:{editors:list(raw.editors,200)}),tags:list(raw.tags??[],100),note:raw.note??'',savePdf:raw.savePdf!==false,
      ...(typeof raw.fullText==='boolean'?{fullText:raw.fullText}:{}),...(typeof raw.transcript==='boolean'?{transcript:raw.transcript}:{}),...(raw.readingList===true?{readingList:true}:{}),
      ...(typeof raw.collectionId==='string'&&raw.collectionId.length<=200?{collectionId:raw.collectionId}:{}),...(typeof raw.updateId==='string'&&raw.updateId.length<=200?{updateId:raw.updateId}:{})};
  };
  /** The candidate's names in one role (authors by default; a creator without a role is an author). */
  K.creatorNames=(candidate,role='author')=>role==='author'&&candidate.authors?.length?candidate.authors:(candidate.creators??[]).filter(c=>((c.creator??c).role??'author')===role).map(c=>{const n=c.creator??c;return n.literal||[n.given,n.family].filter(Boolean).join(' ');}).filter(Boolean);
  K.targetPreferences=function(raw={}) {
    const valid=t=>t&&typeof t.workspaceId==='string'&&t.workspaceId.length<=200&&(t.collectionId===undefined||typeof t.collectionId==='string'&&t.collectionId.length<=200);
    const target=t=>({workspaceId:t.workspaceId,...(t.collectionId?{collectionId:t.collectionId}:{})});
    const sites=Object.fromEntries(Object.entries(raw?.sites??{}).filter(([site,t])=>{try{return new URL(site).origin===site&&valid(t);}catch{return false;}}).slice(-100).map(([s,t])=>[s,target(t)]));
    const recent=(Array.isArray(raw?.recent)?raw.recent:[]).filter(valid).slice(0,10).map(target);
    return {sites,recent};
  };
  K.rememberTarget=function(raw,site,target) {
    const prefs=K.targetPreferences(raw), normalized=K.targetPreferences({sites:{[site]:target},recent:[target]});
    if (!normalized.recent.length||!normalized.sites[site]) throw Error('Choose a valid save destination');
    delete prefs.sites[site];prefs.sites[site]=normalized.recent[0];
    return K.targetPreferences({sites:prefs.sites,recent:[target,...prefs.recent.filter(t=>t.workspaceId!==target.workspaceId||t.collectionId!==target.collectionId)]});
  };
  K.collectionTree=function(collections,query='') {
    const all=Array.isArray(collections)?collections:[],byId=new Map(all.map(c=>[c.id,c])),visible=new Set(),needle=query.trim().toLocaleLowerCase();
    for(const c of all) if(!needle||String(c.name).toLocaleLowerCase().includes(needle)){let at=c;const seen=new Set();while(at&&!seen.has(at.id)){seen.add(at.id);visible.add(at.id);at=byId.get(at.parentId);}}
    const result=[],seen=new Set();
    function append(parent,depth){for(const c of all.filter(c=>c.parentId===parent||parent===null&&!byId.has(c.parentId))){if(seen.has(c.id)||!visible.has(c.id))continue;seen.add(c.id);result.push({...c,depth});append(c.id,depth+1);}}
    append(null,0);for(const c of all)if(!seen.has(c.id)&&visible.has(c.id))result.push({...c,depth:0});
    return result;
  };
  /** Where per-document citation settings are kept: the page without query or fragment. */
  K.documentKey=url=>{try{const u=new URL(url);if(!/^https?:$/.test(u.protocol))return '';return `${u.origin}${u.pathname}`.slice(0,2000);}catch{return '';}};
  /** Per-document style, locale, LaTeX command and .bib file; anything else is dropped. */
  K.documentSettings=function(raw={}){
    const out={},v=raw&&typeof raw==='object'?raw:{};
    if(typeof v.style==='string'&&v.style.length<=500&&v.style)out.style=v.style;
    if(typeof v.locale==='string'&&/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(v.locale))out.locale=v.locale;
    if(['cite','citep','citet','parencite','textcite','autocite'].includes(v.citeCommand))out.citeCommand=v.citeCommand;
    if(typeof v.bibliography==='string'&&v.bibliography.length<=512&&(!v.bibliography||/\.bib$/i.test(v.bibliography)))out.bibliography=v.bibliography;
    return out;
  };
  if(typeof module!=='undefined')module.exports=K;
})(globalThis);
