// Outside-Key port of key_cite::links. No platform or network dependencies.
export type Metadata = Record<string, unknown>;
export interface CitationLink { publicId: string; keyId: string; workspaceId: string; metadata: Metadata }
export const MAX_METADATA_BYTES = 1536;
const bytes = (s: string) => new TextEncoder().encode(s);
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw Error("Citation metadata must be JSON");
  return encoded;
}
const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export function origin(host: string): string {
  const u = new URL(host);
  if (u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || u.search || u.hash) throw Error("Citation host must be an HTTPS origin");
  return u.origin;
}
function valid(l: CitationLink) {
  if (!l.keyId || !l.workspaceId || bytes(l.keyId).length > 512 || bytes(l.workspaceId).length > 512) throw Error("Citation needs bounded source and workspace ids");
  if (bytes(l.publicId).length > 2048 || !(l.publicId === "-" || /^(doi|isbn|arxiv|pmid|pmcid|url):.+$/s.test(l.publicId))) throw Error("Invalid public identifier");
  if (!l.metadata || Array.isArray(l.metadata) || typeof l.metadata !== "object" || bytes(canonical(l.metadata)).length > MAX_METADATA_BYTES) throw Error("Invalid or oversized citation metadata");
}
export function build(host: string, l: CitationLink): string {
  valid(l);
  const m = btoa(String.fromCharCode(...bytes(canonical(l.metadata)))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
  return `${origin(host)}/r/${encode(l.publicId)}?k=${encode(l.keyId)}&w=${encode(l.workspaceId)}&m=${m}`;
}
export function parse(host: string, href: string): CitationLink {
  if (href.length > 16000) throw Error("Citation URL too long");
  const u = new URL(href);
  if (u.origin !== origin(host) || u.username || u.password || !u.pathname.startsWith("/r/")) throw Error("Wrong citation URL");
  const get = (key: string) => { const all = u.searchParams.getAll(key); if (all.length !== 1) throw Error(`Citation needs one ${key} parameter`); return all[0]; };
  const m = get("m");
  if (m.length > MAX_METADATA_BYTES * 4 / 3 || !/^[A-Za-z0-9_-]+$/.test(m)) throw Error("Invalid metadata encoding");
  const raw = atob(m.replace(/-/g,"+").replace(/_/g,"/"));
  // Reject noncanonical base64 encodings, like Rust's strict decoder.
  if (btoa(raw).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"") !== m) throw Error("Invalid metadata encoding");
  const l = { publicId: decodeURIComponent(u.pathname.slice(3)), keyId: get("k"), workspaceId: get("w"), metadata: JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(Uint8Array.from(raw,c=>c.charCodeAt(0)))) };
  valid(l); citationItems(l,href); return l;
}
export function citationItems(l:CitationLink,href:string):Metadata[] {
  const groups = new URL(href).searchParams.getAll('cite');
  if (!groups.length) return [{id:l.keyId}];
  if (groups.length !== 1) throw Error('Citation needs at most one cite parameter');
  const list:unknown = JSON.parse(groups[0]);
  // One link per cited work: `n` names the works this link stands for (default the first), and
  // its source is the first of them. `g` names the citation the link belongs to.
  if (!Array.isArray(list) || !list.length || list.length > 64 || list[linkWorks(href,list.length)[0]]?.id !== l.keyId) throw Error('Citation group does not match its source');
  linkGroup(href);
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id || bytes(item.id).length > 512) throw Error('Invalid citation source');
    for (const key of ['locator','label','prefix','suffix']) if (item[key] != null && typeof item[key] !== 'string') throw Error('Invalid citation locator');
    for (const key of ['suppressAuthor','authorOnly','narrative']) if (item[key] != null && typeof item[key] !== 'boolean') throw Error('Invalid citation flag');
  }
  return list;
}
/** The indexes of the works a link stands for (`n=0,2`), first the one it opens; default 0. */
export function linkWorks(href:string,count:number):number[] {
  const all = new URL(href).searchParams.getAll('n');
  if (all.length > 1) throw Error('Citation needs at most one n parameter');
  if (!all.length) return [0];
  const out = all[0].split(',').map(s=>/^\d{1,2}$/.test(s) ? Number(s) : NaN);
  if (!out.length || out.some(i=>!(i >= 0 && i < count)) || new Set(out).size !== out.length) throw Error('Invalid citation work index');
  return out;
}
/** The citation a link belongs to, when one citation has a link per work. */
export function linkGroup(href:string):string|undefined {
  const all = new URL(href).searchParams.getAll('g');
  if (all.length > 1) throw Error('Citation needs at most one g parameter');
  if (all.length && !/^[A-Za-z0-9_-]{1,64}$/.test(all[0])) throw Error('Invalid citation group id');
  return all[0];
}
export function deepLink(host: string, l: CitationLink): string { return build(host,l).replace(`${origin(host)}/r/`,"key://cite/"); }
const shorten = (s: string, n: number) => { let out = ""; for (const c of s) { if (bytes(out+c).length > n) break; out += c; } return out; };
export function compactMetadata(csl: Metadata): Metadata {
  const out: Metadata = {};
  for (const [key,n] of Object.entries({type:60,title:480,"container-title":200,volume:32,issue:32,page:64,publisher:160,URL:300})) {
    const v = csl[key];
    if (typeof v === "string" && v.trim()) {
      if (key === "URL" && (!safeUrl(v.trim()) || bytes(v.trim()).length > n)) continue;
      out[key] = shorten(v.trim(),n);
    }
  }
  if (Array.isArray(csl.author)) {
    const names = csl.author.slice(0,6).filter(n=>n && typeof n === "object").map(name=> {
      const out: Metadata = {};
      for (const [key,n] of [["family",80],["given",60]] as const) { const v = typeof name[key] === "string" ? name[key] : (key === "family" ? name.literal : undefined); if (typeof v === "string" && v.trim()) out[key] = shorten(v.trim(),n); }
      return out;
    }).filter(n=>Object.keys(n).length);
    if (names.length) out.author = names;
  }
  const year = (csl.issued as {"date-parts"?:number[][]})?.["date-parts"]?.[0]?.[0];
  if (Number.isInteger(year) && year && year >= -9999 && year <= 9999) out.issued = {"date-parts":[[year]]};
  while (bytes(canonical(out)).length > MAX_METADATA_BYTES) {
    if (Array.isArray(out.author) && out.author.length > 1) { out.author.pop(); continue; }
    const strings = Object.entries(out).filter((p): p is [string,string] => typeof p[1] === "string").sort(([a,x],[b,y])=> bytes(y).length - bytes(x).length || b.localeCompare(a));
    if (!strings.length) break;
    const [key,value] = strings[0]; out[key] = shorten(value, Math.floor(bytes(value).length/2));
  }
  return out;
}
export function publicId(csl: Metadata): string {
  for (const [key,prefix] of [["DOI","doi"],["ISBN","isbn"],["arxivId","arxiv"],["PMID","pmid"],["PMCID","pmcid"]]) {
    const s = csl[key]; if (typeof s === "string" && s.trim() && bytes(s.trim()).length <= 1800) return `${prefix}:${prefix === "doi" ? s.trim().replace(/^(https:\/\/doi.org\/|doi:)/,"") : s.trim()}`;
  }
  if (typeof csl.number === "string" && csl.number.startsWith("arXiv:")) return `arxiv:${csl.number.slice(6)}`;
  if (typeof csl.URL === "string" && bytes(csl.URL).length <= 1800) { try { if (safeUrl(csl.URL)) return `url:${csl.URL}`; } catch {} }
  return "-";
}

function safeUrl(s:string):boolean { try { const u = new URL(s); return ["http:","https:"].includes(u.protocol) && !u.username && !u.password; } catch { return false; } }
