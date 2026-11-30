// Retain metadata evidence, never article bodies, executable scripts or session tokens.
import { JSDOM, VirtualConsole } from 'jsdom';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const fields = new Set(['@context','@graph','@id','@type','mainEntity','mainEntityOfPage','name','headline','headLine','alternateName','abstract','description','author','creator','familyName','givenName','publisher','provider','isPartOf','datePublished','dateModified','dateCreated','uploadDate','copyrightYear','volumeNumber','issueNumber','pagination','pageStart','pageEnd','isbn','issn','identifier','propertyID','value','sameAs','url','inLanguage','duration','embedUrl','contentUrl','isAccessibleForFree','articleSection','license']);
function prune(value, depth = 0) {
  if (depth > 12) return undefined;
  if (Array.isArray(value)) return value.slice(0,150).map(v => prune(v, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => fields.has(k)).map(([k,v]) => [k, prune(v,depth+1)]));
  return typeof value === 'string' ? value.slice(0,3000) : value;
}
export function trim(html) {
  const dom = new JSDOM(html, { virtualConsole: new VirtualConsole() }), doc = dom.window.document;
  const clean = new JSDOM('<!doctype html><html><head></head><body><main></main></body></html>'), out = clean.window.document;
  const copy = e => out.importNode(e, true);
  out.documentElement.lang = doc.documentElement.lang;
  const title = out.createElement('title'); title.textContent = doc.title; out.head.append(title);
  for (const e of doc.querySelectorAll('meta[name],meta[property],link[rel],base[href]')) {
    const name = e.getAttribute('name') || e.getAttribute('property') || '';
    if (e.tagName === 'META' && !/^(citation_|dc[.:]|dcterms[.:]|prism[.:]|bepress_citation_|eprints[.:]|og[:_-]|twitter:|article[:_]|video:|book:|author$|description$|date$|pubdate$|publish_date$|publication_doi$|title$|publisher$|govuk:(first-published-at|primary-publishing-organisation))/.test(name.toLowerCase())) continue;
    if (e.tagName === 'LINK' && !/\b(canonical|alternate|author|unapi-server)\b/i.test(e.rel)) continue;
    if (/reference|springer_api_url/i.test(name)) continue;
    const c = out.createElement(e.tagName.toLowerCase());
    for (const k of ['name','property','content','rel','href','type']) if (e.hasAttribute(k)) c.setAttribute(k, e.getAttribute(k));
    out.head.append(c);
  }
  for (const e of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { const s = out.createElement('script'); s.type = 'application/ld+json'; s.textContent = JSON.stringify(prune(JSON.parse(e.textContent))); out.head.append(s); } catch {}
  }
  const main = out.querySelector('main'), seen = new Set();
  const selectors = 'h1,[rel="author"],.byline,[class*="byline__name"],[itemprop="author"],[itemprop="datePublished"],time[datetime],.ltx_personname,.authors-info,.stats-document-abstract-doi,.stats-document-abstract-publishedIn,.doc-abstract-confdate,.abstract,.abstract-text,.field--name-field-abstract,.Z3988,.unapi-id';
  for (const e of [...doc.querySelectorAll(selectors)].slice(0,60)) {
    if (e.closest('nav,footer,aside')) continue;
    const text = e.textContent.replace(/\s+/g,' ').trim();
    if (seen.has(text) || (text.length > 1200 && !/abstract/.test(e.className))) continue; seen.add(text);
    const c = out.createElement(e.tagName.toLowerCase());
    for (const k of ['class','itemprop','itemscope','itemtype','rel','href','datetime','title']) if (e.hasAttribute(k)) c.setAttribute(k,e.getAttribute(k));
    c.textContent = text.slice(0,1200); main.append(c);
  }
  // Isolated microdata facts keep their scopes; skip prose properties such as articleBody.
  for (const e of doc.querySelectorAll('[itemscope]')) {
    const type = e.getAttribute('itemtype') ?? '';
    if (!/VideoObject|ScholarlyArticle|Book|Person|Organization/.test(type)) continue;
    const scope = out.createElement('div'); scope.setAttribute('itemscope',''); scope.setAttribute('itemtype',type);
    for (const prop of e.querySelectorAll('[itemprop]')) {
      if (prop.closest('[itemscope]') !== e || !/^(name|headline|author|creator|datePublished|uploadDate|duration|isbn|issn|description)$/.test(prop.getAttribute('itemprop'))) continue;
      const c = out.createElement('meta'); c.setAttribute('itemprop',prop.getAttribute('itemprop')); c.content = (prop.content || prop.getAttribute('datetime') || prop.textContent).slice(0,1200); scope.append(c);
    }
    if (scope.children.length) main.append(scope);
  }
  const result = clean.serialize(); dom.window.close(); clean.window.close(); return result;
}
export async function main(input, output) {
  const entries = JSON.parse(await readFile(join(input,'index.json'),'utf8')); await mkdir(output,{recursive:true});
  const provenance = [];
  for (const e of entries) {
    let html; try { html = await readFile(join(input,`${e.name}.html`),'utf8'); } catch (error) { if(error.code !== 'ENOENT') throw error; }
    if (html) { const result=trim(html); await writeFile(join(output,`${e.name}.html`),result+'\n'); provenance.push({name:e.name,sourceSha256:createHash('sha256').update(html).digest('hex'),fixtureSha256:createHash('sha256').update(result+'\n').digest('hex')}); }
  }
  await writeFile(join(output,'provenance.json'),JSON.stringify(provenance,null,2)+'\n');
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main(process.argv[2] || fileURLToPath(new URL('../../../../../target/page-corpus',import.meta.url)), process.argv[3] || fileURLToPath(new URL('../test/corpus/fixtures',import.meta.url)));
