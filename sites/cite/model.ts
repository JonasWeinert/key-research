import {parse, deepLink, type CitationLink, type Metadata} from './shared/links.ts';
export function safeWebUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try { const u = new URL(value); if (['http:','https:'].includes(u.protocol) && !u.username && !u.password) return u.href; } catch {}
}
const text = (m: Metadata, key: string) => typeof m[key] === 'string' ? m[key] as string : '';
export function registry(publicId: string): {label:string;url:string} | undefined {
  const at = publicId.indexOf(':'); const kind = publicId.slice(0,at), id = publicId.slice(at+1);
  const enc = encodeURIComponent(id);
  switch(kind) {
    case 'doi': return {label:'DOI · doi.org',url:`https://doi.org/${enc}`};
    case 'isbn': return {label:'ISBN · Open Library',url:`https://openlibrary.org/isbn/${enc}`};
    case 'arxiv': return {label:'arXiv',url:`https://arxiv.org/abs/${enc}`};
    case 'pmid': return {label:'PubMed',url:`https://pubmed.ncbi.nlm.nih.gov/${enc}/`};
    case 'pmcid': return {label:'PubMed Central',url:`https://pmc.ncbi.nlm.nih.gov/articles/${enc}/`};
    case 'url': { const url = safeWebUrl(id); return url ? {label:new URL(url).hostname,url} : undefined; }
  }
}
export function reference(link: CitationLink) {
  const m = link.metadata;
  const authors = Array.isArray(m.author) ? m.author.filter(n=>n && typeof n === 'object').map(n=>[typeof n.family === 'string' ? n.family : '',typeof n.given === 'string' ? n.given : ''].filter(Boolean).join(', ')).filter(Boolean).join('; ') : '';
  const rawYear = (m.issued as {'date-parts'?:unknown[][]})?.['date-parts']?.[0]?.[0];
  const year = typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear !== 0 && Math.abs(rawYear) <= 9999 ? String(rawYear) : '';
  const title = text(m,'title') || (link.publicId === '-' ? 'Reference without a public identifier' : link.publicId);
  const volume = [text(m,'volume'),text(m,'issue') ? `(${text(m,'issue')})` : ''].join('');
  const details = [text(m,'container-title'),volume,text(m,'page'),text(m,'publisher')].filter(Boolean).join(', ');
  const citation = [authors,year ? `(${year}).` : '',title + '.',details ? details + '.' : ''].filter(Boolean).join(' ');
  const links = [];
  const identifier = registry(link.publicId); if (identifier) links.push(identifier);
  const url = safeWebUrl(m.URL); if (url && !links.some(l=>l.url === url)) links.push({label:'Publisher or original page',url});
  return {title,authors,year,details,citation,links};
}
export function pageModel(href: string) {
  const u = new URL(href); const link = parse(u.origin,href);
  const app = new URL(deepLink(u.origin,link));
  for (const key of ['cite','g','n']) { const value = u.searchParams.get(key); if (value) app.searchParams.set(key,value); }
  app.hash = u.hash;
  return {...reference(link),link,appUrl:app.href};
}
