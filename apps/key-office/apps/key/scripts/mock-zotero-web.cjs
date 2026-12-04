// A stand-in for zotero.org: the Zotero Web API v3 subset Key's Web API route uses
// (plugins/org.key.zotero/crates/key-zotero/src/webapi.rs) over an in-memory library with
// library versions. It takes the same library as mock-zotero-plugin.cjs ({collections:
// [{key, name, parentKey}], items: [record]}, the plugin's records) and keeps it as the API
// does: flat objects (top-level items, their attachments, notes and annotations as children),
// each with the library version it last changed in.
//
// - GET /keys/current: the key's user and access (one user library, writable).
// - GET /users/1/items?since=&format=versions: {key: version} changed since; with
//   If-Modified-Since-Version at or above the library version, a 304.
// - GET /users/1/items?itemKey=a,b,…: the objects (at most 50 keys, else 400).
// - GET /users/1/collections?since=&format=versions and ?collectionKey=…: the same for collections.
// - GET /users/1/deleted?since=: keys deleted since.
// - PATCH /users/1/items/<key> with If-Unmodified-Since-Version: 412 when the item changed since,
//   else 204 and a new version.
// - Backoff and Retry-After on request (`throttle`), for the rate-limit path.
// Every answer carries Last-Modified-Version. Deterministic: versions count up from 1 in the
// library's order. Used by e2e-large-library.cjs; runs alone too:
//   node scripts/mock-zotero-web.cjs [port]   (prints the base URL and the API key)
const http = require("node:http");

const USER = 1;
const PER_REQUEST = 50;

/** The plugin's record as the API's flat objects: the item and each child with `parentItem`. */
function flatten(record) {
  const out = [];
  const { key, itemType, fields = {}, creators = [], tags = [], collections = [], dateAdded, dateModified, deleted } = record;
  const data = { key, itemType: itemType ?? "journalArticle", ...fields, creators, tags: tags.map((t) => ({ tag: typeof t === "string" ? t : t.tag })), collections, relations: {} };
  data.dateAdded = dateAdded ? String(dateAdded).replace(" ", "T") + (String(dateAdded).endsWith("Z") ? "" : "Z") : "2026-01-01T00:00:00Z";
  data.dateModified = dateModified ?? data.dateAdded;
  if (deleted) data.deleted = 1;
  out.push(data);
  for (const a of record.attachments ?? []) {
    out.push({ key: a.key, itemType: "attachment", parentItem: key, title: a.title ?? "", linkMode: a.linkMode ?? "imported_file", contentType: a.contentType ?? "application/pdf", filename: a.filename ?? (a.path ? a.path.split("/").pop() : ""), tags: [], relations: {} });
    for (const n of a.annotations ?? []) {
      out.push({ key: n.key, itemType: "annotation", parentItem: a.key, annotationType: n.type ?? "highlight", annotationText: n.text ?? "", annotationComment: n.comment ?? "", annotationColor: n.color ?? "#ffd400", annotationSortIndex: n.sortIndex ?? "00000|000000|00000", annotationPosition: JSON.stringify({ pageIndex: n.pageIndex ?? 0, rects: [] }), tags: [] });
    }
  }
  for (const n of record.notes ?? []) out.push({ key: n.key, itemType: "note", parentItem: key, note: n.html ?? `<p>${n.text ?? n.title ?? ""}</p>`, tags: [], relations: {} });
  return out;
}

/** Starts the mock. `library` as mock-zotero-plugin.cjs takes it. */
async function startMockZoteroWeb({ port = 0, apiKey = "e2eZoteroWebKey000000000", library = { collections: [], items: [] } } = {}) {
  let version = 0;
  const items = new Map(); // key → {version, data}
  const collections = new Map();
  const deleted = []; // [version, key, "items" | "collections"]
  const patches = [];
  // Requests by kind ("items.versions", "items.304", "items.fetch", "collections.versions", …).
  const counts = {};
  const log = [];
  let throttle = null; // {status, retryAfter, backoff, times}
  const count = (kind) => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    log.push(kind);
  };
  const putObject = (data) => {
    const v = ++version;
    items.set(data.key, { version: v, data: { ...data, version: v } });
  };
  const put = (record) => {
    // Children the record no longer has are deleted, as Zotero would.
    const objects = flatten(record);
    const keep = new Set(objects.map((o) => o.key));
    for (const [key, o] of items) if (key !== record.key && !keep.has(key) && topOf(key) === record.key) erase(key);
    for (const o of objects) putObject(o);
  };
  const topOf = (key) => {
    let current = key;
    for (let i = 0; i < 4; i++) {
      const parent = items.get(current)?.data.parentItem;
      if (!parent) return current;
      current = parent;
    }
    return current;
  };
  const erase = (key) => {
    const children = [...items.values()].filter((o) => o.data.parentItem === key).map((o) => o.data.key);
    for (const child of children) erase(child);
    if (!items.delete(key)) return;
    deleted.push([++version, key, "items"]);
  };
  const putCollection = (c) => {
    const v = ++version;
    collections.set(c.key, { version: v, data: { key: c.key, version: v, name: c.name, parentCollection: c.parentKey ?? false, relations: {} } });
  };
  for (const c of library.collections ?? []) putCollection(c);
  for (const record of library.items ?? []) put(record);

  /** An object as the API sends it: its key and version beside its data. */
  const wrap = (o) => ({ key: o.data.key, version: o.version, library: { type: "user", id: USER, name: "e2e" }, links: {}, meta: {}, data: o.data });

  const answer = (req, body) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const q = url.searchParams;
    const route = url.pathname;
    const head = { "Last-Modified-Version": String(version) };
    const send = (status, value, extra = {}) => {
      const text = value === undefined ? "" : JSON.stringify(value);
      return [status, { ...head, ...extra, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)) }, text];
    };
    if (req.headers["zotero-api-key"] !== apiKey) return count("forbidden"), send(403, "Forbidden");
    if (throttle && throttle.times > 0) {
      throttle.times--;
      count(`throttled.${throttle.status}`);
      const extra = {};
      if (throttle.retryAfter != null) extra["Retry-After"] = String(throttle.retryAfter);
      if (throttle.status === 200 && throttle.backoff != null) extra.Backoff = String(throttle.backoff);
      if (throttle.status !== 200) return send(throttle.status, undefined, extra);
    }
    const since = Number(q.get("since") ?? 0) || 0;
    const prefix = `/users/${USER}`;
    if (req.method === "GET" && route === "/keys/current") {
      count("keys");
      return send(200, { key: apiKey, userID: USER, username: "e2e", access: { user: { library: true, files: true, notes: true, write: true }, groups: {} } });
    }
    if (req.method === "GET" && route === `${prefix}/groups`) return count("groups"), send(200, []);
    if (req.method === "GET" && route === `${prefix}/items`) {
      if (q.get("format") === "versions") {
        const ims = Number(req.headers["if-modified-since-version"]);
        if (req.headers["if-modified-since-version"] != null && ims >= version) {
          count("items.304");
          return [304, head, ""];
        }
        count("items.versions");
        const map = {};
        for (const [key, o] of items) if (o.version > since) map[key] = o.version;
        return send(200, map, { "Total-Results": String(Object.keys(map).length) });
      }
      const keys = (q.get("itemKey") ?? "").split(",").filter(Boolean);
      if (keys.length > PER_REQUEST) return count("items.tooMany"), send(400, "Too many keys");
      count("items.fetch");
      return send(200, keys.map((k) => items.get(k)).filter(Boolean).map(wrap));
    }
    if (req.method === "GET" && route === `${prefix}/collections`) {
      if (q.get("format") === "versions") {
        count("collections.versions");
        const map = {};
        for (const [key, o] of collections) if (o.version > since) map[key] = o.version;
        return send(200, map);
      }
      const keys = (q.get("collectionKey") ?? "").split(",").filter(Boolean);
      if (keys.length > PER_REQUEST) return count("collections.tooMany"), send(400, "Too many keys");
      count("collections.fetch");
      return send(200, keys.map((k) => collections.get(k)).filter(Boolean).map(wrap));
    }
    if (req.method === "GET" && route === `${prefix}/deleted`) {
      count("deleted");
      const of = (kind) => deleted.filter(([v, , k]) => v > since && k === kind).map(([, key]) => key);
      return send(200, { collections: of("collections"), searches: [], items: of("items"), tags: [], settings: [] });
    }
    const patch = route.match(new RegExp(`^${prefix}/items/([A-Z0-9]+)$`));
    if (patch && (req.method === "PATCH" || req.method === "PUT")) {
      const key = patch[1];
      const o = items.get(key);
      if (!o) return count("write.404"), send(404, "Not found");
      const precondition = Number(req.headers["if-unmodified-since-version"]);
      if (req.headers["if-unmodified-since-version"] == null) return count("write.428"), send(428, "If-Unmodified-Since-Version not provided");
      if (precondition !== o.version) return count("write.412"), send(412, "Item has been modified since specified version");
      let change;
      try {
        change = JSON.parse(body || "{}");
      } catch {
        return count("write.400"), send(400, "Invalid JSON");
      }
      count("write.204");
      patches.push({ key, change });
      const data = req.method === "PUT" ? { ...change, key } : { ...o.data, ...change, key };
      putObject(data);
      return [204, { "Last-Modified-Version": String(version) }, ""];
    }
    count(`unknown ${req.method} ${route}`);
    return send(400, `Unknown request ${req.method} ${route}`);
  };

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const [status, headers, text] = answer(req, body);
      res.writeHead(status, headers).end(text);
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    port: server.address().port,
    apiKey,
    userID: USER,
    version: () => version,
    /** Adds or replaces an item (the plugin's record shape). */
    put: (record) => put(record),
    /** Changes an item's top-level fields as Zotero would: `change(fields)` edits a copy. */
    edit: (key, change) => {
      const o = items.get(key);
      const data = structuredClone(o.data);
      change(data);
      putObject(data);
      return items.get(key).data;
    },
    erase,
    item: (key) => items.get(key),
    patches,
    counts,
    /** Requests since the last mark: `mark()` then `since(mark)`. */
    mark: () => log.length,
    since: (at) => log.slice(at).reduce((acc, kind) => ((acc[kind] = (acc[kind] ?? 0) + 1), acc), {}),
    /** The next `times` answers are a `status` (429, 503) with Retry-After, or carry Backoff (status 200). */
    throttle: (next) => (throttle = next ? { times: 1, ...next } : null),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

module.exports = { startMockZoteroWeb, flatten };

if (require.main === module) {
  startMockZoteroWeb({ port: Number(process.argv[2]) || 0 }).then((mock) => console.log(`Mock zotero.org at ${mock.base}, API key ${mock.apiKey}`));
}
