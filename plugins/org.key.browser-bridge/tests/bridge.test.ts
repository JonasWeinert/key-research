import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowedRequest, BrowserBridge } from "../main/bridge";

let dir: string;
let bridge: BrowserBridge;
let port: number;
const base = () => `http://127.0.0.1:${port}`;

/** A request as the extension (or a web page, with `origin`) would make it. */
function call(path: string, init: { method?: string; token?: string; origin?: string; body?: string | Buffer; host?: string } = {}) {
  return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    const request = httpRequest(
      { host: "127.0.0.1", port, path, method: init.method ?? "GET", headers: { host: init.host ?? `127.0.0.1:${port}`, ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.origin ? { origin: init.origin } : {}) } },
      (response) => {
        const parts: Buffer[] = [];
        response.on("data", (c: Buffer) => parts.push(c));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(parts) }));
      },
    );
    request.on("error", reject);
    request.end(init.body);
  });
}
async function pair(id = "chrome", name = "Google Chrome") {
  const url = bridge.beginPairing({ id, name });
  const page = (await call(new URL(url).pathname)).body.toString("utf8");
  const token = /data-key-token="([^"]+)"/.exec(page)![1];
  return { url, token };
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "key-bridge-"));
  port = 48000 + Math.floor(Math.random() * 1500);
  bridge = await new BrowserBridge({ file: join(dir, "bridge.json"), incoming: join(dir, "incoming"), port }).start();
});
afterEach(async () => {
  bridge.stop();
  // A pairing's save may still be writing; the folder goes after it.
  await bridge.saved();
  await rm(dir, { recursive: true, force: true });
});

describe("allowedRequest", () => {
  it("answers this server's own address only, and never a web page", () => {
    expect(allowedRequest({ host: "127.0.0.1:47615" })).toBe(true);
    expect(allowedRequest({ host: "127.0.0.1:47615", origin: "chrome-extension://abcdef" })).toBe(true);
    expect(allowedRequest({ host: "127.0.0.1:47615", origin: "moz-extension://abcdef" })).toBe(true);
    expect(allowedRequest({ host: "127.0.0.1:47615", origin: "https://evil.example" })).toBe(false);
    expect(allowedRequest({ host: "evil.example" })).toBe(false);
    expect(allowedRequest({ host: "localhost:47615" })).toBe(false);
  });
});

describe("BrowserBridge", () => {
  it("answers nothing without a token, and nothing to a web page", async () => {
    expect((await call("/next?browser=chrome")).status).toBe(401);
    expect((await call("/next?browser=chrome", { token: "x".repeat(43) })).status).toBe(401);
    const { token } = await pair();
    expect((await call("/next?browser=chrome", { token, origin: "https://evil.example" })).status).toBe(403);
    expect((await call("/status/abc", { method: "POST", token, host: "evil.example" })).status).toBe(403);
  });

  it("pairs a browser when its extension first uses the token from Key's page", async () => {
    expect(bridge.status().browsers).toEqual([]);
    const { url, token } = await pair();
    expect(bridge.status().browsers).toEqual([]);
    const poll = call("/next?browser=chrome&version=0.1.0", { token });
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge.status().browsers).toMatchObject([{ id: "chrome", name: "Google Chrome", connected: true, version: "0.1.0" }]);
    expect(JSON.parse(await readFile(join(dir, "bridge.json"), "utf8")).browsers[0].token).toBe(token);
    // The page says so, and no longer carries the token.
    expect(JSON.parse((await call(`${new URL(url).pathname}/state`)).body.toString())).toEqual({ paired: true });
    expect((await call(new URL(url).pathname)).body.toString()).not.toContain("data-key-token");
    await bridge.unpair("chrome");
    expect((await poll).status).toBe(204);
    expect((await call("/next", { token })).status).toBe(401);
  });

  it("walks the person through installing the extension, for their kind of browser", async () => {
    const chrome = (await call(new URL(bridge.beginPairing({ id: "chrome", name: "Google Chrome", kind: "chrome" })).pathname)).body.toString();
    expect(chrome).toContain("Accessing full texts through your institution requires the Key browser extension.");
    expect(chrome).toContain("chrome://extensions");
    expect(chrome).not.toContain("about:debugging");
    const firefox = (await call(new URL(bridge.beginPairing({ id: "firefox", name: "Firefox", kind: "firefox" })).pathname)).body.toString();
    expect(firefox).toContain("about:debugging#/runtime/this-firefox");
    expect(firefox).toContain("Connect Firefox to Key");
  });

  it("shows the extension's folder from the connect page, and only for a live link", async () => {
    bridge.stop();
    const shown: string[] = [];
    bridge = await new BrowserBridge({ file: join(dir, "bridge.json"), incoming: join(dir, "incoming"), port, revealExtension: (kind) => (shown.push(kind), true) }).start();
    const path = new URL(bridge.beginPairing({ id: "firefox", name: "Firefox", kind: "firefox" })).pathname;
    expect((await call(`${path}/folder`, { method: "POST", origin: `http://127.0.0.1:${port}` })).status).toBe(204);
    expect(shown).toEqual(["firefox"]);
    expect((await call("/pair/not-a-code/folder", { method: "POST" })).status).toBe(404);
    expect((await call(`${path}/folder`, { method: "POST", origin: "https://evil.example" })).status).toBe(403);
    expect(shown).toEqual(["firefox"]);
  });

  it("keeps the pairing across a restart", async () => {
    const { token } = await pair();
    void call("/next", { token });
    await new Promise((r) => setTimeout(r, 50));
    bridge.stop();
    bridge = await new BrowserBridge({ file: join(dir, "bridge.json"), incoming: join(dir, "incoming"), port }).start();
    expect(bridge.status().browsers).toMatchObject([{ id: "chrome", connected: false }]);
  });

  it("says so when no browser is connected", async () => {
    expect(await bridge.fetchPdf("https://publisher.example/article")).toMatchObject({ ok: false, reason: "not-connected" });
  });

  it("hands a job to the waiting extension and takes its PDF", async () => {
    const { token } = await pair();
    const poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const seen: string[] = [];
    const fetching = bridge.fetchPdf("https://publisher.example/article", { onStatus: (s) => seen.push(s) });
    const job = JSON.parse((await poll).body.toString());
    expect(job).toMatchObject({ kind: "pdf", url: "https://publisher.example/article" });
    await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "opened" }) });
    expect((await call(`/result/${job.id}?from=${encodeURIComponent("https://cdn.example/a.pdf")}`, { method: "POST", token, body: Buffer.from("%PDF-1.7 test") })).status).toBe(204);
    const result = await fetching;
    expect(result).toMatchObject({ ok: true, from: "https://cdn.example/a.pdf", bytes: 13, browser: "chrome" });
    expect(result.ok && (await readFile(result.path, "latin1"))).toBe("%PDF-1.7 test");
    expect(seen).toEqual(["opened"]);
    // The job is over: nothing more is taken for it.
    expect((await call(`/result/${job.id}`, { method: "POST", token, body: Buffer.from("%PDF-again") })).status).toBe(410);
  });

  it("refuses a file that is not a PDF", async () => {
    const { token } = await pair();
    const poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const fetching = bridge.fetchPdf("https://publisher.example/article", { timeoutMs: 300 });
    const job = JSON.parse((await poll).body.toString());
    expect((await call(`/result/${job.id}`, { method: "POST", token, body: Buffer.from("<html>Sign in</html>") })).status).toBe(400);
    expect(await fetching).toMatchObject({ ok: false, reason: "timeout" });
  });

  it("ends a job at once when the page asks for the person and nobody is waiting", async () => {
    const { token } = await pair();
    const poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const fetching = bridge.fetchPdf("https://publisher.example/article");
    const job = JSON.parse((await poll).body.toString());
    const next = call("/next", { token });
    await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "needs-you", detail: "sign-in|login.library.example" }) });
    expect(await fetching).toMatchObject({ ok: false, reason: "needs-you", host: "login.library.example" });
    // Its tab is closed.
    expect(JSON.parse((await next).body.toString())).toEqual({ kind: "cancel", for: job.id });
  });

  it("says what the person is needed for, once per need, and takes them to the tab", async () => {
    const { token } = await pair();
    const poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const needs: string[] = [];
    const fetching = bridge.fetchPdf("https://publisher.example/article", { stay: true, waitForPersonMs: 5000, onNeedsYou: (n) => void needs.push(`${n.what} ${n.host} ${n.browser.name} ${n.jobId.length}`) });
    const job = JSON.parse((await poll).body.toString());
    expect(job).toMatchObject({ kind: "pdf", stay: true });
    const say = (detail: string) => call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "needs-you", detail }) });
    await say("sign-in|login.library.example");
    await say("sign-in|login.library.example");
    await say("page|www.publisher.example");
    expect(needs).toEqual(["sign-in login.library.example Google Chrome 36", "page www.publisher.example Google Chrome 36"]);
    // Show: the extension is asked to bring that tab forward, and Key learns which browser.
    const next = call("/next", { token });
    expect(bridge.show(job.id)).toMatchObject({ id: "chrome", name: "Google Chrome" });
    expect(JSON.parse((await next).body.toString())).toEqual({ kind: "show", for: job.id });
    await call(`/result/${job.id}`, { method: "POST", token, body: Buffer.from("%PDF-1.4") });
    expect(await fetching).toMatchObject({ ok: true });
    expect(bridge.show(job.id)).toBeUndefined();
  });

  it("gives a waiting job up when it is cancelled, or when the person does not come", async () => {
    const { token } = await pair();
    let poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const cancelled = bridge.fetchPdf("https://publisher.example/a", { stay: true, waitForPersonMs: 5000 });
    const first = JSON.parse((await poll).body.toString());
    bridge.cancel(first.id);
    expect(await cancelled).toMatchObject({ ok: false, reason: "closed" });
    // A page to click through that nobody clicks: no PDF.
    poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const waited = bridge.fetchPdf("https://publisher.example/b", { stay: true, waitForPersonMs: 80 });
    let job = JSON.parse((await poll).body.toString());
    if (job.kind !== "pdf") job = JSON.parse((await call("/next", { token })).body.toString());
    await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "needs-you", detail: "page|www.publisher.example" }) });
    expect(await waited).toMatchObject({ ok: false, reason: "no-pdf", host: "www.publisher.example" });
  });

  it("waits for the person when asked to, and takes the PDF that follows", async () => {
    const { token } = await pair();
    const poll = call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    const fetching = bridge.fetchPdf("https://publisher.example/article", { waitForPersonMs: 5000 });
    const job = JSON.parse((await poll).body.toString());
    await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "needs-you", detail: "check|publisher.example" }) });
    await call(`/result/${job.id}`, { method: "POST", token, body: Buffer.from("%PDF-1.4") });
    expect(await fetching).toMatchObject({ ok: true });
  });

  it("reports a refusal and a page without a PDF", async () => {
    const { token } = await pair();
    for (const [status, detail, reason, host] of [
      ["refused", "403|www.publisher.example", "refused", "www.publisher.example"],
      ["no-pdf", "www.publisher.example", "no-pdf", "www.publisher.example"],
    ] as const) {
      const poll = call("/next", { token });
      await new Promise((r) => setTimeout(r, 30));
      const fetching = bridge.fetchPdf("https://publisher.example/article");
      const job = JSON.parse((await poll).body.toString());
      await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status, detail }) });
      expect(await fetching).toMatchObject({ ok: false, reason, host });
    }
  });

  it("fetches only https addresses", async () => {
    const { token } = await pair();
    void call("/next", { token });
    await new Promise((r) => setTimeout(r, 30));
    expect(await bridge.fetchPdf("file:///etc/passwd")).toMatchObject({ ok: false, reason: "failed" });
  });

  it("hands on the PDF's own address, and keeps the article's page for when no PDF comes", async () => {
    const { token } = await pair();
    const first = call("/next?browser=chrome", { token });
    await new Promise((r) => setTimeout(r, 30));
    const fetching = bridge.fetchPdf("https://publisher.example/article/1", { pdf: "https://publisher.example/article/1/pdf", title: "An article" });
    const job = JSON.parse((await first).body.toString());
    // The title is for the card the extension shows on a page that needs the person.
    expect(job).toMatchObject({ kind: "pdf", url: "https://publisher.example/article/1", pdf: "https://publisher.example/article/1/pdf", title: "An article" });
    // The page as the browser shows it: only https pages, only for a running job.
    expect((await call(`/page/${job.id}?url=${encodeURIComponent("http://plain.example/")}`, { method: "POST", token, body: "<html></html>" })).status).toBe(400);
    expect((await call(`/page/nothing?url=${encodeURIComponent("https://publisher.example/article/1")}`, { method: "POST", token, body: "<html></html>" })).status).toBe(410);
    expect((await call(`/page/${job.id}?url=${encodeURIComponent("https://publisher.example/article/1")}`, { method: "POST", token, body: "<html><title>An article</title></html>" })).status).toBe(204);
    await call(`/status/${job.id}`, { method: "POST", token, body: JSON.stringify({ status: "no-pdf", detail: "publisher.example" }) });
    const result = await fetching;
    expect(result).toMatchObject({ ok: false, reason: "no-pdf", page: { url: "https://publisher.example/article/1" } });
    expect(await readFile((result as { page: { path: string } }).page.path, "utf8")).toContain("An article");
  });

  it("leaves the page out when the PDF came", async () => {
    const { token } = await pair();
    const first = call("/next?browser=chrome", { token });
    await new Promise((r) => setTimeout(r, 30));
    const fetching = bridge.fetchPdf("https://publisher.example/article/2");
    const job = JSON.parse((await first).body.toString());
    expect(job.pdf).toBeUndefined();
    await call(`/page/${job.id}?url=${encodeURIComponent("https://publisher.example/article/2")}`, { method: "POST", token, body: "<html></html>" });
    await call(`/result/${job.id}?from=${encodeURIComponent("https://publisher.example/2.pdf")}`, { method: "POST", token, body: Buffer.from("%PDF-1.7 test") });
    const result = await fetching;
    expect(result).toMatchObject({ ok: true });
    expect("page" in result).toBe(false);
  });
});

describe("BrowserBridge outbox", () => {
  const block = { latex: "% key-review:rv_1/prisma\n\\begin{figure}…\\end{figure}", html: "<figure>…</figure>", marker: "key-review:rv_1/prisma", link: "key://review/rv_1/output/prisma" };
  it("hands a review output to the extension that takes it, and hears whether it was inserted", async () => {
    const { token } = await pair();
    const other = (await pair("firefox", "Firefox")).token;
    expect((await call("/outbox")).status).toBe(401);
    // A waiting extension is told there is something to take; it then asks for it.
    const waiting = call("/next?browser=chrome", { token });
    await new Promise((r) => setTimeout(r, 50));
    const put = bridge.outboxPut({ block, target: { editor: "overleaf" } });
    expect(put).toMatchObject({ queued: true, connected: true });
    expect(JSON.parse((await waiting).body.toString("utf8"))).toEqual({ kind: "outbox" });
    expect(bridge.outboxStatus(put.id)).toEqual({ id: put.id, state: "pending" });
    const taken = JSON.parse((await call("/outbox", { token })).body.toString("utf8"));
    expect(taken.items).toEqual([{ id: put.id, block, target: { editor: "overleaf" } }]);
    // Taken once: the other browser gets nothing and may not answer for it.
    expect(JSON.parse((await call("/outbox", { token: other })).body.toString("utf8")).items).toEqual([]);
    expect((await call(`/outbox/${put.id}`, { token: other, method: "POST", body: JSON.stringify({ ok: true }) })).status).toBe(410);
    expect((await call(`/outbox/${put.id}`, { token, method: "POST", body: "not json" })).status).toBe(400);
    expect((await call(`/outbox/${put.id}`, { token, method: "POST", body: JSON.stringify({ ok: true, detail: "Inserted at the cursor" }) })).status).toBe(204);
    expect(bridge.outboxStatus(put.id)).toEqual({ id: put.id, state: "inserted", detail: "Inserted at the cursor" });
    // Acknowledged once.
    expect((await call(`/outbox/${put.id}`, { token, method: "POST", body: JSON.stringify({ ok: false }) })).status).toBe(410);
  });
  it("says a failure as the extension put it, and expires what no browser took", async () => {
    let now = 1_000_000;
    bridge.stop();
    bridge = await new BrowserBridge({ file: join(dir, "bridge.json"), incoming: join(dir, "incoming"), port, now: () => now }).start();
    const { token } = await pair();
    const failed = bridge.outboxPut({ block });
    expect(failed.connected).toBe(false);
    await call("/outbox", { token });
    await call(`/outbox/${failed.id}`, { token, method: "POST", body: JSON.stringify({ ok: false, detail: "Open the document in the browser, then send the output again" }) });
    expect(bridge.outboxStatus(failed.id)).toMatchObject({ state: "failed", detail: "Open the document in the browser, then send the output again" });
    const left = bridge.outboxPut({ block });
    now += 11 * 60_000;
    expect(bridge.outboxStatus(left.id)).toMatchObject({ state: "expired" });
    expect(JSON.parse((await call("/outbox", { token })).body.toString("utf8")).items).toEqual([]);
    expect(() => bridge.outboxPut({ block: null as never })).toThrow("needs its block");
    expect(bridge.outboxStatus("missing")).toBeUndefined();
  });
});

describe("BrowserBridge floating button settings", () => {
  const mine = { enabled: false, categories: { academic: true, preprint: false, book: true, video: true, news: true, editors: false }, allow: ["nature.com"], block: ["*.example.org"] };
  it("starts from the extension's defaults until a browser or Key says", async () => {
    const { token } = await pair();
    expect(JSON.parse((await call("/settings", { token })).body.toString())).toEqual({
      settings: { enabled: true, categories: { academic: true, preprint: true, book: true, video: true, news: false, editors: true }, allow: [], block: [] },
      changedAt: 0,
    });
    expect((await call("/settings")).status).toBe(401);
  });

  it("takes a browser's newer copy, ignores an older one, and keeps it across a restart", async () => {
    const { token } = await pair();
    const post = (pill: unknown, changedAt: unknown) => call("/settings", { method: "POST", token, body: JSON.stringify({ pill, changedAt }) });
    expect((await post(mine, Date.now())).status).toBe(200);
    expect(bridge.pillSettings().settings).toEqual(mine);
    const older = await post({ ...mine, enabled: true }, 5);
    expect(JSON.parse(older.body.toString()).settings.enabled).toBe(false);
    expect((await post(mine, "now")).status).toBe(400);
    expect((await call("/settings", { method: "POST", token, body: "not json" })).status).toBe(400);
    bridge.stop();
    await bridge.saved();
    bridge = await new BrowserBridge({ file: join(dir, "bridge.json"), incoming: join(dir, "incoming"), port }).start();
    expect(bridge.pillSettings().settings).toEqual(mine);
  });

  it("drops what is not a site and tells the other connected browsers of a change", async () => {
    const chrome = (await pair()).token;
    const firefox = (await pair("firefox", "Firefox")).token;
    const waiting = call("/next?browser=firefox", { token: firefox });
    const own = call("/next?browser=chrome", { token: chrome });
    await new Promise((r) => setTimeout(r, 50));
    const changed: number[] = [];
    bridge.onChange(() => changed.push(1));
    // From Chrome: Firefox is told, Chrome (which sent it) is not.
    await call("/settings", { method: "POST", token: chrome, body: JSON.stringify({ pill: { ...mine, allow: ["Nature.com/", "not a site", "https://ac.uk"] }, changedAt: Date.now() }) });
    expect(JSON.parse((await waiting).body.toString())).toEqual({ kind: "settings" });
    expect(bridge.pillSettings().settings.allow).toEqual(["nature.com", "ac.uk"]);
    expect(changed.length).toBeGreaterThan(0);
    // From Key's Settings: every connected browser is told.
    const again = call("/next?browser=firefox", { token: firefox });
    await new Promise((r) => setTimeout(r, 30));
    const state = await bridge.setPillSettings({ ...mine, enabled: true });
    expect(state.settings.enabled).toBe(true);
    expect(JSON.parse((await own).body.toString())).toEqual({ kind: "settings" });
    expect(JSON.parse((await again).body.toString())).toEqual({ kind: "settings" });
  });
});
