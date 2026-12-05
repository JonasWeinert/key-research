#!/usr/bin/env node
// Checks data/journal-feeds/journal-feeds.json (see data/journal-feeds/README.md).
//
//   node tools/journal-feeds/check.mjs [file]           schema only (offline)
//   node tools/journal-feeds/check.mjs --live [file]    also re-verifies every publisher rule:
//       looks up the example ISSN in OpenAlex, checks the rule matches it and derives the example
//       feed, fetches the feed and checks its items belong to that journal
//   node tools/journal-feeds/check.mjs --all [file]     --live plus every per-ISSN `journals` override
//   --only <id,id>                                      limit live checks to these rule ids
//
// Exits 1 when anything fails. Network: generic User-Agent, one request at a time, short pauses.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FILE = resolve(HERE, "../../data/journal-feeds/journal-feeds.json");
// The User-Agent Key's feed reader sends. Some publishers (Springer) challenge browser-like agents.
export const FEED_AGENT = "Key/0.1 (feed reader; +https://github.com/key-app)";
const API_AGENT = "Key/0.1 (journal feed list check)";
const IDENTIFIES = ["doi", "pii", "link", "issn", "title"];
const ISSN_KINDS = ["print", "electronic", "any"];
const PLACEHOLDERS = ["issn", "issn_nodash", "code"];

export function issnValid(issn) {
  if (typeof issn !== "string" || !/^\d{4}-\d{3}[\dX]$/.test(issn)) return false;
  const d = issn.replace("-", "");
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(d[i]) * (8 - i);
  const check = (11 - (sum % 11)) % 11;
  return d[7] === (check === 10 ? "X" : String(check));
}

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isHttps = (s) => { try { return new URL(s).protocol === "https:"; } catch { return false; } };

export function expand(template, { issn = "", code = "" }) {
  return template.replaceAll("{issn_nodash}", issn.replace("-", "")).replaceAll("{issn}", issn).replaceAll("{code}", code);
}

export function deriveCode(rule, homepage) {
  if (!rule.code) return "";
  const m = String(homepage || "").match(new RegExp(rule.code.pattern));
  return m?.[1] || "";
}

export function ruleMatches(rule, source) {
  const names = [source.host_organization_name, ...(source.host_organization_lineage_names || [])].filter(Boolean).map((n) => n.toLowerCase());
  const byName = (rule.match.publisher || []).some((p) => names.includes(p.toLowerCase()));
  const byHome = (rule.match.homepage || []).some((h) => String(source.homepage_url || "").includes(h));
  return byName || byHome;
}

/** Schema check. Returns a list of error strings (empty when valid). */
export function validateSchema(doc) {
  const errors = [];
  const err = (where, msg) => errors.push(`${where}: ${msg}`);
  if (!doc || typeof doc !== "object") return ["file: not a JSON object"];
  if (doc.version !== 1) err("version", "must be 1");
  if (!isDate(doc.updated)) err("updated", "must be YYYY-MM-DD");
  if (!Array.isArray(doc.publishers)) err("publishers", "must be an array");
  const ids = new Set();
  for (const [i, r] of (doc.publishers || []).entries()) {
    const at = `publishers[${i}]${r?.id ? ` (${r.id})` : ""}`;
    if (!r || typeof r !== "object") { err(at, "not an object"); continue; }
    if (typeof r.id !== "string" || !/^[a-z0-9-]+$/.test(r.id)) err(at, "id must be lower-case letters, digits, hyphens");
    else if (ids.has(r.id)) err(at, "duplicate id"); else ids.add(r.id);
    if (typeof r.name !== "string" || !r.name) err(at, "name missing");
    const m = r.match;
    if (!m || typeof m !== "object") err(at, "match missing");
    else {
      for (const k of ["publisher", "homepage"]) if (m[k] !== undefined && !(Array.isArray(m[k]) && m[k].every((s) => typeof s === "string" && s))) err(at, `match.${k} must be an array of non-empty strings`);
      if (!(m.publisher?.length || m.homepage?.length)) err(at, "match needs a publisher or homepage entry");
    }
    if (typeof r.feed !== "string") err(at, "feed missing");
    else {
      const used = [...r.feed.matchAll(/\{([^}]*)\}/g)].map((x) => x[1]);
      for (const u of used) if (!PLACEHOLDERS.includes(u)) err(at, `unknown placeholder {${u}}`);
      if (used.includes("code") !== Boolean(r.code)) err(at, "{code} in feed and a code rule go together");
      if (!used.length) err(at, "feed has no placeholder (use a journals override instead)");
      if (!r.feed.startsWith("{code}") && !isHttps(expand(r.feed, { issn: "0000-0000", code: "x" }))) err(at, "feed must be an https URL");
    }
    if (!ISSN_KINDS.includes(r.issn)) err(at, `issn must be one of ${ISSN_KINDS.join(", ")}`);
    if (r.code !== undefined) {
      if (r.code?.from !== "homepage") err(at, 'code.from must be "homepage"');
      // Key's kernel compiles these with Rust's regex crate (RE2 syntax): no lookaround, no backreferences.
      if (/\(\?<?[=!]|\\[1-9]|\\k</.test(String(r.code?.pattern))) err(at, "code.pattern must not use lookaround or backreferences (Rust regex / RE2 syntax)");
      try {
        const groups = new RegExp(`${r.code?.pattern}|`).exec("").length - 1;
        if (groups !== 1) err(at, "code.pattern needs exactly one capture group");
      } catch (e) { err(at, `code.pattern does not compile: ${e.message}`); }
    }
    if (r.identifies !== undefined && !IDENTIFIES.includes(r.identifies)) err(at, `identifies must be one of ${IDENTIFIES.join(", ")}`);
    if (r.note !== undefined && typeof r.note !== "string") err(at, "note must be a string");
    if (!isDate(r.verified)) err(at, "verified must be YYYY-MM-DD");
    const ex = r.example;
    if (!ex || !issnValid(ex.issn)) err(at, "example.issn must be a valid ISSN");
    if (!ex || !isHttps(ex.feed)) err(at, "example.feed must be an https URL");
    else if (typeof r.feed === "string" && !r.code && ex.issn && expand(r.feed, { issn: ex.issn }) !== ex.feed) err(at, "example.feed is not the feed template applied to example.issn");
    else if (typeof r.feed === "string" && r.code) {
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const shape = new RegExp(`^${r.feed.split("{code}").map((p) => esc(expand(p, { issn: ex.issn }))).join(".+")}$`);
      if (!shape.test(ex.feed)) err(at, "example.feed does not fit the feed template");
    }
  }
  const j = doc.journals ?? {};
  if (typeof j !== "object" || Array.isArray(j)) err("journals", "must be an object of ISSN -> feed URL");
  else for (const [k, v] of Object.entries(j)) {
    if (!issnValid(k)) err(`journals["${k}"]`, "not a valid ISSN");
    if (!isHttps(v)) err(`journals["${k}"]`, "must be an https URL");
  }
  return errors;
}

// ---- live checks ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastApi = 0;
async function openalex(path) {
  const wait = 350 - (Date.now() - lastApi);
  if (wait > 0) await sleep(wait);
  lastApi = Date.now();
  const res = await fetch(`https://api.openalex.org/${path}`, { headers: { "user-agent": API_AGENT }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`OpenAlex ${res.status}`);
  return res.json();
}

async function sourceByIssn(issn) {
  const r = await openalex(`sources?filter=issn:${issn}&select=id,display_name,host_organization_name,homepage_url,issn`);
  return r.results?.[0] ?? null;
}

async function fetchFeed(url) {
  const res = await fetch(url, { headers: { "user-agent": FEED_AGENT, accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(30000) });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!/<rss[\s>]|<feed[\s>]|<rdf:RDF[\s>]/i.test(body.slice(0, 4000))) throw new Error("not RSS/Atom");
  const head = body.split(/<item[\s>]|<entry[\s>]/i)[0];
  const title = head.match(/<title[^>]*>\s*(?:<!\[CDATA\[)?\s*([^<\]]*)/i)?.[1]?.trim() ?? "";
  const items = body.split(/<item[\s>]|<entry[\s>]/i).slice(1);
  return { body, title, items };
}

const DOI = /10\.\d{4,9}\/[^\s"<>&?#]+/;
function itemDoi(item) {
  for (const re of [/<prism:doi>([^<]+)/i, /<dc:identifier>(?:doi:)?([^<]+)/i, /<(?:link|guid|id)[^>]*>([^<]+)/i, /href="([^"]+)"/i]) {
    const m = item.match(re)?.[1]?.match(DOI);
    if (m) return m[0];
  }
  return item.match(DOI)?.[0];
}
const cleanDoi = (d) => d.replace(/[.,;\]]+$/, "").toLowerCase();

async function membership(dois, belongs) {
  const list = [...new Set(dois.map(cleanDoi))].slice(0, 25);
  if (!list.length) return { found: 0, match: 0 };
  const r = await openalex(`works?filter=doi:${list.map((d) => encodeURIComponent(`https://doi.org/${d}`)).join("|")}&per-page=50&select=doi,primary_location,locations`);
  let match = 0;
  for (const w of r.results || []) if ([w.primary_location, ...(w.locations || [])].some((l) => l?.source && belongs(l.source))) match++;
  return { found: (r.results || []).length, match, asked: list.length };
}

const norm = (s) => s.toLowerCase().replace(/&amp;/g, "&").replace(/[^a-z0-9]+/g, " ").trim();

/** Verifies that `feed` is the journal `source`'s own feed, the way `identifies` allows. */
async function verifyFeed(feedUrl, identifies, source, issn) {
  const feed = await fetchFeed(feedUrl);
  if (!feed.items.length) throw new Error("feed has no items");
  const belongs = (s) => s.id === source.id || (s.issn || []).some((i) => (source.issn || []).includes(i));
  if (identifies === "doi" || identifies === "link") {
    const dois = identifies === "doi"
      ? feed.items.map(itemDoi).filter(Boolean)
      : feed.items.map((it) => it.match(/jmir\.org\/\d{4}\/\d+\/e(\d+)/)?.[1]).filter(Boolean).map((n) => `10.2196/${n}`);
    if (!dois.length) throw new Error(`${feed.items.length} items, none with a DOI`);
    const m = await membership(dois, belongs);
    if (!m.found) return { warn: `${feed.items.length} items; none of ${m.asked} DOIs in OpenAlex yet (indexing lag?)` };
    if (m.match < Math.min(3, m.found)) throw new Error(`only ${m.match} of ${m.found} items belong to ${source.display_name}`);
    return { ok: `${feed.items.length} items, ${m.match}/${m.found} confirmed in OpenAlex` };
  }
  if (identifies === "pii") {
    const nodash = (source.issn || [issn]).map((i) => i.replace("-", ""));
    const piis = [...feed.body.matchAll(/pii\/S(\d{7}[\dX])/gi)].map((x) => x[1]);
    const hit = piis.filter((p) => nodash.includes(p)).length;
    if (hit < Math.min(3, feed.items.length)) throw new Error(`only ${hit} PIIs carry the journal's ISSN`);
    return { ok: `${feed.items.length} items, ${hit} PII links with the journal's ISSN` };
  }
  if (identifies === "issn") {
    if (!(source.issn || [issn]).some((i) => feed.body.includes(i))) throw new Error("feed does not carry the journal's ISSN");
    return { ok: `${feed.items.length} items, feed carries the ISSN` };
  }
  if (!norm(feed.title).includes(norm(source.display_name))) throw new Error(`channel title "${feed.title}" does not name ${source.display_name}`);
  return { ok: `${feed.items.length} items, channel title names the journal` };
}

async function main(argv) {
  const live = argv.includes("--live") || argv.includes("--all");
  const all = argv.includes("--all");
  const onlyAt = argv.indexOf("--only");
  const only = onlyAt >= 0 ? new Set(argv[onlyAt + 1].split(",")) : null;
  const file = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--only") ?? DEFAULT_FILE;
  let doc;
  try { doc = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`cannot read ${file}: ${e.message}`); return 1; }
  const errors = validateSchema(doc);
  for (const e of errors) console.error(`schema: ${e}`);
  console.log(`schema: ${errors.length ? `${errors.length} error(s)` : "ok"} (${doc.publishers?.length ?? 0} rules, ${Object.keys(doc.journals ?? {}).length} overrides)`);
  if (errors.length || !live) return errors.length ? 1 : 0;

  let failures = 0;
  for (const r of doc.publishers) {
    if (only && !only.has(r.id)) continue;
    try {
      const src = await sourceByIssn(r.example.issn);
      if (!src) throw new Error(`example ISSN ${r.example.issn} not in OpenAlex`);
      if (!ruleMatches(r, src)) throw new Error(`rule does not match ${src.display_name} (publisher "${src.host_organization_name}", homepage ${src.homepage_url})`);
      if (r.code) {
        const code = deriveCode(r, src.homepage_url);
        const derived = code && expand(r.feed, { issn: r.example.issn, code });
        if (derived !== r.example.feed) throw new Error(`homepage ${src.homepage_url} gives ${derived || "no code"}, not the example feed`);
      }
      const res = await verifyFeed(r.example.feed, r.identifies ?? "doi", src, r.example.issn);
      console.log(`${res.warn ? "warn" : "ok  "} ${r.id}: ${src.display_name}: ${res.ok ?? res.warn}`);
    } catch (e) {
      failures++;
      console.log(`FAIL ${r.id}: ${r.example.feed}: ${e.message}`);
    }
  }
  if (all) {
    const byUrl = new Map();
    for (const [issn, url] of Object.entries(doc.journals ?? {})) byUrl.set(url, [...(byUrl.get(url) ?? []), issn]);
    for (const [url, issns] of byUrl) {
      try {
        const src = await sourceByIssn(issns[0]);
        if (!src) throw new Error(`ISSN ${issns[0]} not in OpenAlex`);
        const res = await verifyFeed(url, "doi", src, issns[0]);
        console.log(`${res.warn ? "warn" : "ok  "} journal ${issns.join(",")}: ${src.display_name}: ${res.ok ?? res.warn}`);
      } catch (e) {
        failures++;
        console.log(`FAIL journal ${issns.join(",")}: ${url}: ${e.message}`);
      }
    }
  }
  console.log(failures ? `${failures} failure(s)` : "live: all ok");
  return failures ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
