(function(root){
 const K=root.KeyBrowser??={};
 K.createSaveView=function({doc,state,send,changed,reload,cite}){
  const el=(tag,text,cls)=>{const n=doc.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const link=(label,id)=>{const a=el('a',label,'button');a.href=`key://source/${encodeURIComponent(id)}?w=${encodeURIComponent(state.workspace.id)}`;return a;};
  if(state.saved){const box=el('section','','state');const icon=el('div','','state-icon');if(K.panelIcon)icon.append(K.panelIcon(doc,'check'));box.append(icon,el('h1','Saved to Key'),el('p',state.saved.title));
   if(state.saved.pdfError)box.append(el('p',`Page saved. PDF not attached: ${state.saved.pdfError}`,'detail'));
   const row=el('div','','actions');row.append(link('Open in Key',state.saved.id));const button=el('button','Cite','primary');button.onclick=cite;row.append(button);box.append(row);return box;
  }
  const candidate=state.preview.candidate??{},draft=K.saveDraft(state.draft),targets=state.targets??{},form=el('form','','save-form');
  const hit=state.preview.matches?.find(m=>m.certain),possible=state.preview.matches?.find(m=>!m.certain);
  if(hit){draft.updateId=hit.sourceId;const banner=el('div','','duplicate');banner.append(el('strong','Already in your library'),link('Open',hit.sourceId));form.append(banner);}
  else if(possible){const banner=el('div','','duplicate');banner.append(el('span','Possibly in your library'),link('Open',possible.sourceId));form.append(banner);}
  if(state.preview.enrichment?.status==='unavailable')form.append(el('p',state.preview.enrichment.message,'detail'));
  const field=(label,key,{tag='input',parent=form,rows,placeholder}={})=>{const wrap=el('label','','edit-field');wrap.append(el('span',label));const input=el(tag);input.name=key;input.value=draft.patch[key]??candidate[key]??'';if(rows)input.rows=rows;if(placeholder)input.placeholder=placeholder;
   input.oninput=()=>{draft.patch[key]=input.value;persist();};wrap.append(input);parent.append(wrap);return input;};
  const persist=()=>{try{changed(K.saveDraft(draft));}catch(error){errorBox.textContent=error.message;}};
  const type=el('label','','edit-field');type.append(el('span','Type'));const select=el('select');select.name='itemType';
  for(const [value,label]of [['journalArticle','Journal article'],['preprint','Preprint'],['conferencePaper','Conference paper'],['book','Book'],['bookSection','Book chapter'],['thesis','Thesis'],['report','Report'],['dataset','Dataset'],['computerProgram','Software'],['newspaperArticle','News article'],['blogPost','Blog post'],['encyclopediaArticle','Encyclopedia entry'],['videoRecording','Video'],['podcast','Podcast episode'],['artwork','Image'],['webpage','Web page']]){const o=el('option',label);o.value=value;select.append(o);}
  const chosenType=draft.patch.itemType??candidate.itemType??'webpage';if(![...select.options].some(o=>o.value===chosenType)){const o=el('option',({article:'Journal article',chapter:'Book chapter','conference-paper':'Conference paper',software:'Software'})[chosenType]??chosenType);o.value=chosenType;select.append(o);}
  select.value=chosenType;select.onchange=()=>{draft.patch.itemType=select.value;persist();};type.append(select);form.append(type);
  const title=field('Title','title',{tag:'textarea',rows:2});title.required=true;title.maxLength=2000;
  const authors=el('div','','edit-field');authors.append(el('span','Authors'));const chips=el('div','','author-chips'),names=[...(draft.authors??K.creatorNames(candidate))];const authorInput=el('input');authorInput.placeholder='Add an author';authorInput.setAttribute('aria-label','Add an author');
  const renderAuthors=()=>{chips.replaceChildren();names.forEach((name,i)=>{const chip=el('span','','author-chip');chip.append(el('span',name));const remove=el('button','×');remove.type='button';remove.setAttribute('aria-label',`Remove ${name}`);remove.onclick=()=>{names.splice(i,1);draft.authors=[...names];persist();renderAuthors();};chip.append(remove);chips.append(chip);});};renderAuthors();
  authorInput.onkeydown=event=>{if(event.key==='Enter'&&!event.metaKey&&!event.ctrlKey&&!event.isComposing){event.preventDefault();const name=authorInput.value.trim();if(name){names.push(name);draft.authors=[...names];authorInput.value='';persist();renderAuthors();}}};authors.append(chips,authorInput);form.append(authors);
  field('Journal or container','containerTitle');const bibliographic=el('div','','field-grid');form.append(bibliographic);
  for(const [label,key]of [['Date','date'],['Volume','volume'],['Issue','issue'],['Pages','pages']])field(label,key,{parent:bibliographic});
  field('Publisher','publisher');const identifiers=el('details','','metadata-details');identifiers.append(el('summary','Identifiers & language'));form.append(identifiers);
  for(const [label,key]of [['DOI','doi'],['ISBN','isbn'],['ISSN','issn'],['PubMed ID','pmid'],['PMC ID','pmcid'],['arXiv ID','arxivId'],['Language','language']])field(label,key,{parent:identifiers});
  const abstract=el('details','','metadata-details');abstract.append(el('summary','Abstract or description'));form.append(abstract);field('Abstract or description','abstract',{tag:'textarea',rows:6,parent:abstract});
  const destination=el('section','','destination');destination.append(el('h2','Save to'));form.append(destination);
  const workspaceLabel=el('label','','edit-field');workspaceLabel.append(el('span','Library'));const workspace=el('select');workspace.name='workspace';for(const w of targets.workspaces??[state.workspace]){const o=el('option',w.name);o.value=w.id;workspace.append(o);}workspace.value=state.workspace.id;workspace.onchange=()=>void reload(workspace.value,draft);workspaceLabel.append(workspace);destination.append(workspaceLabel);
  const collectionLabel=el('label','','edit-field');collectionLabel.append(el('span','Collection'));const search=el('input');search.type='search';search.placeholder='Find a collection';search.setAttribute('aria-label','Find a collection');const collections=el('select');collections.name='collection';collections.size=4;collections.setAttribute('aria-label','Collection');
  const drawCollections=()=>{collections.replaceChildren();const all=el('option','All sources');all.value='';collections.append(all);for(const c of K.collectionTree(targets.collections,search.value)){const o=el('option',`${'\u00a0\u00a0'.repeat(c.depth)}${c.name}`);o.value=c.id;collections.append(o);}collections.value=draft.collectionId??'';};drawCollections();search.oninput=drawCollections;
  collections.onchange=()=>{if(collections.value)draft.collectionId=collections.value;else delete draft.collectionId;persist();labelButton();};collectionLabel.append(search,collections);destination.append(collectionLabel);
  const recent=(targets.preferences?.recent??[]).filter(t=>(targets.workspaces??[]).some(w=>w.id===t.workspaceId)).slice(0,3);if(recent.length){const row=el('div','','recent-targets');row.append(el('span','Recent','detail'));for(const t of recent){const w=targets.workspaces.find(w=>w.id===t.workspaceId);const c=targets.collections?.find(c=>t.workspaceId===state.workspace.id&&c.id===t.collectionId);const button=el('button',c?.name??w.name,'quiet');button.type='button';button.onclick=()=>{if(t.workspaceId!==state.workspace.id)void reload(t.workspaceId,{...draft,collectionId:t.collectionId});else{draft.collectionId=t.collectionId;drawCollections();persist();labelButton();}};row.append(button);}destination.append(row);}
  const tags=el('label','','edit-field');tags.append(el('span','Tags'));const tagsInput=el('input');tagsInput.name='tags';tagsInput.placeholder='Add tags, separated by commas';tagsInput.value=draft.tags.join(', ');tagsInput.oninput=()=>{draft.tags=tagsInput.value.split(',').map(s=>s.trim()).filter(Boolean);persist();};tags.append(tagsInput);form.append(tags);
  const note=el('label','','edit-field');note.append(el('span','Note'));const noteInput=el('textarea');noteInput.name='note';noteInput.rows=2;noteInput.value=draft.note;noteInput.oninput=()=>{draft.note=noteInput.value;persist();};note.append(noteInput);form.append(note);
  const pdfUrl=state.preview.hints?.find(h=>h.mediaType==='application/pdf')?.url;
  if(pdfUrl){const label=el('label','','check-field');const checkbox=el('input');checkbox.type='checkbox';checkbox.name='savePdf';checkbox.checked=draft.savePdf;checkbox.onchange=()=>{draft.savePdf=checkbox.checked;persist();};label.append(checkbox,el('span','Save PDF with this page'));form.append(label);}
  const errorBox=el('p','','form-error');errorBox.role='alert';form.append(errorBox);
  const button=el('button','','primary save-button');button.type='submit';const labelButton=()=>{const name=targets.collections?.find(c=>c.id===draft.collectionId)?.name??state.workspace.name;button.textContent=`${hit?'Update in':'Save to'} ${name}`;};labelButton();form.append(button,el('p','⌘ / Ctrl + Enter to save','shortcut-help'));
  const save=async()=>{if(button.disabled||!form.reportValidity())return;button.disabled=true;button.textContent='Saving…';errorBox.textContent='';
   try {const result=await send({keyUi:'save',tabId:state.tab.id,url:state.tab.url,workspaceId:state.workspace.id,intent:state.intent,draft:K.saveDraft(draft),pdfUrl});
    await send({keyUi:'rememberTarget',tabId:state.tab.id,target:{workspaceId:state.workspace.id,...(draft.collectionId?{collectionId:draft.collectionId}:{})}}).catch(()=>{});
    changed(K.saveDraft(draft),result);
   }catch(error){errorBox.textContent=`${error.message} Your edits are kept. Retry when ready.`;button.disabled=false;labelButton();}
  };
  form.onsubmit=event=>{event.preventDefault();void save();};form.onkeydown=event=>{if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)&&!event.isComposing){event.preventDefault();void save();}};
  return form;
 };
 if(typeof module!=='undefined')module.exports=K;
})(globalThis);
