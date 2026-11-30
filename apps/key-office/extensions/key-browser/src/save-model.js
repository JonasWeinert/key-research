/* UI-only draft and destination state. Rust validates and applies source edits. */
(function(root) {
  const K=root.KeyBrowser ??= {};
  K.draftFields=['itemType','title','containerTitle','date','volume','issue','pages','doi','isbn','issn','pmid','pmcid','arxivId','publisher','abstract','language'];
  K.saveDraft=function(raw={}) {
    const patch={};
    for(const [key,value]of Object.entries(raw?.patch??{})) {
      if(!K.draftFields.includes(key)||typeof value!=='string'||value.length>(key==='abstract'?20000:2000))throw Error('Invalid metadata draft');
      patch[key]=value;
    }
    const list=(value,max)=>{if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||v.length>500))throw Error('Invalid draft list');return [...new Set(value.map(v=>v.trim()).filter(Boolean))];};
    if(typeof (raw.note??'')!=='string'||(raw.note??'').length>10000)throw Error('Invalid draft note');
    return {patch,...(raw.authors===undefined?{}:{authors:list(raw.authors,200)}),tags:list(raw.tags??[],100),note:raw.note??'',savePdf:raw.savePdf===true,
      ...(typeof raw.collectionId==='string'&&raw.collectionId.length<=200?{collectionId:raw.collectionId}:{}),...(typeof raw.updateId==='string'&&raw.updateId.length<=200?{updateId:raw.updateId}:{})};
  };
  K.creatorNames=candidate=>candidate.authors?.length?candidate.authors:(candidate.creators??[]).map(c=>{const n=c.creator??c;return n.literal||[n.given,n.family].filter(Boolean).join(' ');}).filter(Boolean);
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
  if(typeof module!=='undefined')module.exports=K;
})(globalThis);
