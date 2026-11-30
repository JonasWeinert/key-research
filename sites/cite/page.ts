import {pageModel} from './model.ts';
const el = (id:string) => document.getElementById(id)!;
function show() {
  if (!location.pathname.startsWith('/r/')) return;
  try {
    const m = pageModel(location.href);
    document.title = `${m.title} · Key`;
    for (const [id,value] of Object.entries({title:m.title,authors:[m.authors,m.year].filter(Boolean).join(' · '),details:m.details,citation:m.citation,identifier:m.link.publicId === '-' ? 'No public identifier was included.' : m.link.publicId})) el(id).textContent = value;
    el('work').hidden = false; el('message').hidden = true;
    const open = el('open') as HTMLAnchorElement; open.href = m.appUrl;
    for (const l of m.links) { const li = document.createElement('li'), a = document.createElement('a'); a.href = l.url; a.textContent = l.label; a.rel = 'noreferrer noopener'; li.append(a); el('links').append(li); }
    if (!m.links.length) el('links').textContent = 'No public source link was included.';
    el('copy').addEventListener('click',async()=> { try { if (!navigator.clipboard) throw Error('Clipboard unavailable'); await navigator.clipboard.writeText(m.citation); el('status').textContent='Reference copied.'; } catch { el('status').textContent='Select and copy the reference text below.'; } });
    // One attempt, in a child frame so the web reference always remains available.
    setTimeout(()=> { if (document.visibilityState !== 'visible') return; const frame = document.createElement('iframe'); frame.hidden=true; frame.title='Open citation in Key'; frame.src=m.appUrl; document.body.append(frame); el('status').textContent='If Key did not open, you can read the reference here or try “Open in Key”.'; setTimeout(()=>frame.remove(),2000); },700);
  } catch { el('title').textContent='This citation link could not be read.'; el('message').textContent='The link may be incomplete or contain invalid metadata. Ask the sender for a fresh link. The public identifier, if present, is in your address bar after /r/.'; }
}
show();
