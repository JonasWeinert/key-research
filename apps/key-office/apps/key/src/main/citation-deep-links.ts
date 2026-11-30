// Window routing only; Rust validates/decodes the citation and resolves its library source.
export function citationWorkspace(href:string):string | undefined {
  if (href.length > 16000) return;
  try {
    const u = new URL(href);
    if (u.protocol !== 'key:' || u.hostname !== 'cite' || u.username || u.password || u.port || !u.pathname.slice(1)) return;
    for (const key of ['k','w']) if (u.searchParams.getAll(key).length !== 1 || !u.searchParams.get(key)) return;
    return u.searchParams.get('w')!;
  } catch { return; }
}
export function citationTarget(href:string,known:string[],fallback?:string):string | undefined {
  const requested = citationWorkspace(href);
  return requested && known.includes(requested) ? requested : fallback;
}
/** Preserve this app preference; URL construction and its default remain Rust-owned. */
export function citationHostSetting(value:unknown):string {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash ? u.origin : '';
  } catch { return ''; }
}
