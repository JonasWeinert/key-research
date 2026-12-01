// Library proxies, against a local fake EZproxy. Key's own browser is no longer sent through
// them (docs/institutional-access.md): a link through the library's login is not recognised
// or offered, nothing is remembered from browsing and a journal loads at its own address. The
// person's proxies are still kept for Find PDF in their own browser: they import from a
// fixture zotero.sqlite and fixture Zotero Connector storage (Chrome, Firefox). Settings ›
// Library access shows the institution, not a proxy list.
// Every *.test host resolves to the local server (Chromium's host resolver rules).
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { mkdtemp, mkdir, readFile, writeFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { tmpdir } = require("node:os");

const fixtures = path.resolve(__dirname, "../../../../../tests/fixtures");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await wait(150);
  }
}
function assert(value, message) {
  if (!value) throw Error(`Assertion failed: ${message}`);
}

async function serve() {
  const base = await readFile(path.join(fixtures, "PUBMED_33599681.pdf"));
  const pdf = (n) => Buffer.concat([base, Buffer.from(`\n%key-proxy-smoke-${n}\n`)]);
  const page = (title, body = "", head = "") =>
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body style="font:15px system-ui;padding:24px;margin:0">${body}</body></html>`;
  const article = (host) =>
    page(
      "Proxied smoke article | Journal of Proxies",
      `<h1>Proxied smoke article</h1><p>Full text, through the library.</p><p><a id="pdf" href="/pdf/2.pdf">Download PDF</a></p>`,
      `<meta name="citation_title" content="Proxied smoke article"><meta name="citation_author" content="Grace Hopper">
       <meta name="citation_doi" content="10.5555/key-proxy-smoke"><meta name="citation_publication_date" content="2024/06/01">
       <meta name="citation_journal_title" content="Journal of Proxies"><meta name="citation_pdf_url" content="http://${host}/pdf/1.pdf">`,
    );
  const log = [];
  // On campus: the publisher lets everyone in, and EZproxy sends campus addresses straight on.
  const state = { campus: false };
  const journals = new Set(["journal.test", "other.test", "third.test"]);
  const paywall = () =>
    page(
      "Paywall | Journal of Proxies",
      `<h1>Sign in through your library</h1><p>Abstract only.</p><p><a href="/action/showLogin?uri=%2Farticle">Access through your institution</a> <button>Get access</button></p>`,
      `<meta name="citation_title" content="Proxied smoke article"><meta name="citation_doi" content="10.5555/key-proxy-smoke">`,
    );
  const server = http.createServer((req, res) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    const url = new URL(req.url, `http://${host}`);
    log.push(`${host}${url.pathname}`);
    const send = (body, type = "text/html") => {
      res.setHeader("content-type", type);
      res.end(body);
    };
    // The proxy: its login sends on to the proxied host (www-site-test.proxy.test).
    if (host === "login.proxy.test" && url.pathname === "/login") {
      res.setHeader("server", "EZproxy");
      const target = new URL(url.searchParams.get("qurl") ?? url.search.replace(/^\?url=/, ""));
      res.statusCode = 302;
      if (state.campus) {
        res.setHeader("location", target.toString());
        return res.end();
      }
      res.setHeader("location", `http://${target.hostname.replace(/-/g, "--").replace(/\./g, "-")}.proxy.test${target.pathname}${target.search}`);
      return res.end();
    }
    if (host.endsWith(".proxy.test")) {
      res.setHeader("server", "EZproxy");
      if (url.pathname === "/article") return send(article(host));
      if (url.pathname === "/paper") return send(page("Another paper", "<h1>Another paper</h1>"));
      const m = url.pathname.match(/^\/pdf\/(\d+)\.pdf$/);
      if (m) return send(pdf(m[1]), "application/pdf");
    }
    // The journal itself: a paywall without the proxy, the full text on campus.
    if (journals.has(host)) {
      const m = url.pathname.match(/^\/pdf\/(\d+)\.pdf$/);
      if (state.campus && m) return send(pdf(`direct-${m[1]}`), "application/pdf");
      if (state.campus && url.pathname === "/article") return send(article(host));
      if (url.pathname.startsWith("/pdf/")) {
        res.statusCode = 403;
        return send(page("Forbidden"));
      }
      if (url.pathname.startsWith("/action/showLogin")) return send(page("Sign in", `<form><input type="password"></form>`));
      return send(paywall());
    }
    res.statusCode = 404;
    send(page("Not found"));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: server.address().port, log, state };
}

/** A LevelDB log with one record putting `key` = `value` (what Chrome's extension storage holds). */
function levelDbLog(key, value) {
  const varint = (n) => {
    const out = [];
    while (n > 0x7f) {
      out.push((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    out.push(n);
    return Buffer.from(out);
  };
  const k = Buffer.from(key);
  const v = Buffer.from(value);
  const head = Buffer.alloc(12);
  head.writeBigUInt64LE(7n, 0);
  head.writeUInt32LE(1, 8);
  const batch = Buffer.concat([head, Buffer.from([1]), varint(k.length), k, varint(v.length), v]);
  const record = Buffer.alloc(7);
  record.writeUInt16LE(batch.length, 4);
  record[6] = 1;
  return Buffer.concat([record, batch]);
}

async function fixturesIn(temp) {
  // Zotero desktop: its legacy proxy tables.
  const zotero = path.join(temp, "zotero");
  await mkdir(zotero, { recursive: true });
  execFileSync("/usr/bin/sqlite3", [
    path.join(zotero, "zotero.sqlite"),
    `CREATE TABLE proxies (proxyID INTEGER PRIMARY KEY, multiHost INT, autoAssociate INT, scheme TEXT);
     CREATE TABLE proxyHosts (hostID INTEGER PRIMARY KEY, proxyID INTEGER, hostname TEXT);
     INSERT INTO proxies VALUES (1, 1, 1, 'https://%h.ezproxy.desktop-uni.edu/%p');
     INSERT INTO proxyHosts VALUES (1, 1, 'www.jstor.org'), (2, 1, 'www.nature.com');`,
  ]);
  // The Connector in Chrome (extension storage) and in Firefox (storage.js).
  const home = path.join(temp, "home");
  const chrome = path.join(home, "Library/Application Support/Google/Chrome/Default/Local Extension Settings/ekhagklcjbdpajgpjgmbionohlpdbjgc");
  await mkdir(chrome, { recursive: true });
  const connector = [{ id: 1, autoAssociate: true, hosts: ["www.tandfonline.com", "link.springer.com"], toProperScheme: "%h.idm.connector-uni.org/%p", toProxyScheme: "https://connector-uni.idm.oclc.org/login?qurl=%u" }];
  await writeFile(path.join(chrome, "000003.log"), levelDbLog("proxies.proxies", JSON.stringify(connector)));
  const firefox = path.join(home, "Library/Application Support/Firefox/Profiles/abcd.default-release/browser-extension-data/zotero@chnm.gmu.edu");
  await mkdir(firefox, { recursive: true });
  await writeFile(
    path.join(firefox, "storage.js"),
    JSON.stringify({ "proxies.proxies": [{ id: 2, type: "openathens", autoAssociate: true, hosts: ["www.sciencedirect.com"], toProxyScheme: "https://go.openathens.net/redirector/firefox-uni.ac.uk?url=%u" }] }),
  );
  return { zotero, home };
}

(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "key-proxies-"));
  await mkdir(path.join(temp, "profile"));
  const shots = path.join(temp, "shots");
  await mkdir(shots);
  const { zotero, home } = await fixturesIn(temp);
  const { server, port, log, state } = await serve();
  const report = {};
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: [...(process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")]), `--host-resolver-rules=MAP *.test 127.0.0.1:${port}`],
    env: {
      ...process.env,
      KEY_SKIP_ONBOARDING: "1",
      KEY_BROWSER_SMOKE: "1",
      KEY_USER_DATA: path.join(temp, "profile"),
      KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"),
      KEY_ZOTERO_DATA_DIR: zotero,
      KEY_PROXY_IMPORT_HOME: home,
      KEY_SIMULATED_NETWORK: "Home network",
    },
  });
  if (process.env.KEY_SMOKE_VERBOSE) app.process().stderr.on("data", (d) => process.stderr.write(`[main] ${d}`));
  try {
    const shell = await app.firstWindow();
    await shell.waitForFunction(() => window.key);
    const tabs = () => shell.evaluate(() => window.key.tabs());
    const activeView = async () => {
      const t = await tabs();
      return t.tabs.find((x) => x.id === t.activeTabId)?.views[0];
    };
    // The person's proxies are org.key.access's typed actions, run in the window's workspace.
    const [ws] = await shell.evaluate(() => window.key.workspaces());
    const proxies = () => shell.evaluate((workspaceId) => window.key.action("access.proxy.list", { workspaceId }), ws.id);
    const open = (url) => shell.evaluate((u) => window.key.tabAction("open-url", { url: u }), url);
    const pageOf = (pattern) => until(async () => app.windows().find((p) => pattern.test(p.url())), `a page at ${pattern}`);
    const shot = (name) => shell.screenshot({ path: path.join(shots, `${name}.png`) });

    // 1. Key's own browser is not sent through a proxy: a link through the library's login
    // loads where the library sends it, nothing is offered in the bar and nothing is remembered.
    await open("http://login.proxy.test/login?qurl=http%3A%2F%2Fjournal.test%2Farticle");
    await pageOf(/^http:\/\/journal-test\.proxy\.test\/article$/);
    await wait(1500);
    assert(!(await activeView())?.web?.proxy?.offer, "no offer to remember the proxy");
    assert((await shell.locator(".key-web-proxy").count()) === 0, "no proxy bar on the page");
    assert((await proxies()).proxies.length === 0, "nothing remembered from browsing");
    // The journal itself loads at its own address, with no redirect.
    await open("http://journal.test/article");
    await pageOf(/^http:\/\/journal\.test\/article$/);
    await wait(800);
    assert((await activeView()).web.url === "http://journal.test/article", "the journal opened directly");
    report.direct = true;

    // 2. The person's proxies are still kept for Find PDF in their own browser: imported from
    // Zotero and its Connectors (Chrome, Firefox).
    const imported = await shell.evaluate((workspaceId) => window.key.action("access.proxy.import", { workspaceId }), ws.id);
    report.found = imported.found;
    const all = await until(async () => {
      const data = await proxies();
      return data.proxies.length >= 3 && data;
    }, "the imported proxies");
    report.imported = all.proxies.map((p) => ({ name: p.name, source: p.source, scheme: p.scheme, hosts: p.hosts }));
    assert(all.proxies.some((p) => p.source === "zotero" && p.hosts.includes("www.jstor.org")), "Zotero desktop's proxy");
    assert(all.proxies.some((p) => p.source === "connector" && p.scheme.includes("connector-uni") && p.hosts.includes("link.springer.com")), "the Chrome Connector's proxy");
    assert(all.proxies.some((p) => p.source === "connector" && p.kind === "openathens"), "the Firefox Connector's OpenAthens");
    // Importing again adds nothing twice.
    await shell.evaluate((workspaceId) => window.key.action("access.proxy.import", { workspaceId }), ws.id);
    assert((await proxies()).proxies.length === all.proxies.length, "a second import adds no duplicates");

    // 3. Settings › Library access is about the institution and the browser extension; the
    // proxy list is no longer edited there.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("open-settings")));
    const settings = shell.locator(".kx-settings");
    await settings.getByRole("button", { name: "Library access", exact: true }).click();
    await settings.getByRole("heading", { name: "Your institution" }).waitFor();
    assert((await settings.getByRole("button", { name: "Add proxy…" }).count()) === 0, "no proxy editing in Settings");
    await shot("settings-light");
    report.count = all.proxies.length;

    console.log("PROXY SMOKE", JSON.stringify(report, null, 1));
    console.log("SCREENSHOTS", shots);
  } finally {
    await app.close().catch(() => undefined);
    server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
