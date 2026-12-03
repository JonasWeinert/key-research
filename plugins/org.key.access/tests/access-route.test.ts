import { describe, expect, it, vi } from "vitest";
import { AccessRoute, browserRouteMessage, type AccessRoutes, type BrowserRouteResult } from "../main/access-route";
import { DEFAULT_ACCESS, sanitizeAccess, type AccessSetting } from "../../../apps/key-office/apps/key/src/shared/access";
import type { FetchOptions, FetchResult, PairedBrowser } from "../../org.key.browser-bridge/main/api";
import { Pacer } from "../main/access-pace";

const elsevier: AccessRoutes = {
  target: "https://www.sciencedirect.com/science/article/pii/S1",
  platform: { id: "elsevier", name: "ScienceDirect" },
  routes: [
    { kind: "proxy", url: "https://lse.idm.oclc.org/login?url=https://www.sciencedirect.com/science/article/pii/S1", label: "Library proxy · LSE" },
    { kind: "saml", url: "https://auth.elsevier.com/ShibAuth/institutionLogin?entityID=x&appReturnURL=y", label: "Institutional sign-in" },
    { kind: "direct", url: "https://www.sciencedirect.com/science/article/pii/S1", label: "Direct" },
  ],
  pace: { min: 5, max: 7 },
};
const ok: FetchResult = { ok: true, path: "/tmp/a.pdf", from: "https://x/a.pdf", bytes: 10, browser: "chrome" };

function setup(answers: FetchResult[], over: Partial<{ settings: AccessSetting; connected: boolean; routes: AccessRoutes; saved: { url: string; name: string }; direct: (url: string) => Promise<string | undefined> }> = {}) {
  let now = 0;
  const pacer = new Pacer(() => now, () => 0);
  const fetchPdf = vi.fn(async (_url: string, _options?: FetchOptions) => answers.shift() ?? ({ ok: false, reason: "failed", detail: "none left" } as FetchResult));
  const sleep = vi.fn(async (ms: number) => void (now += ms));
  const route = new AccessRoute({
    bridge: { connected: (): PairedBrowser | undefined => (over.connected === false ? undefined : { id: "chrome", name: "Google Chrome", token: "t", pairedAt: 0 }), fetchPdf },
    settings: () => over.settings ?? DEFAULT_ACCESS,
    routes: async () => over.routes ?? elsevier,
    savedProxy: () => over.saved,
    direct: over.direct,
    pacer,
    sleep,
  });
  return { route, fetchPdf, sleep, advance: (ms: number) => void (now += ms) };
}

describe("AccessRoute", () => {
  it("asks no other browser without a connected one, or when turned off", async () => {
    const none = setup([], { connected: false });
    expect(none.route.available()).toBe(false);
    expect(await none.route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "skipped", reason: "not-connected" });
    const off = setup([], { settings: { ...DEFAULT_ACCESS, browserRoute: false } });
    expect(off.route.available()).toBe(false);
    expect(await off.route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "skipped", reason: "off" });
    expect(off.fetchPdf).not.toHaveBeenCalled();
  });

  it("gives the person’s browser the PDF’s own address, and passes on the page it showed", async () => {
    const withPdf = { ...wiley, pdf: "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1111/x?download=true" };
    const page = { path: "/tmp/job/Page.html", url: "https://onlinelibrary.wiley.com/doi/10.1111/x" };
    const { route, fetchPdf } = setup([{ ok: false, reason: "no-pdf", detail: "", host: "onlinelibrary.wiley.com", browser: "chrome", page }], { routes: withPdf });
    const result = await route.fetch("w", "https://doi.org/10.1111/x");
    expect(fetchPdf).toHaveBeenCalledWith(withPdf.routes[0].url, expect.objectContaining({ pdf: withPdf.pdf }));
    expect(result).toMatchObject({ status: "failed", reason: "no-pdf", page });
    expect(browserRouteMessage(result as Exclude<BrowserRouteResult, { status: "fetched" }>)).toMatch(/Key saved the page; if you can see the PDF there, open it yourself\./);
  });

  it("asks Key’s own browser for the PDF’s own address before the page", async () => {
    const withPdf = { ...wiley, pdf: "https://onlinelibrary.wiley.com/doi/pdfdirect/10.1111/x?download=true" };
    const direct = vi.fn(async (url: string) => (url === withPdf.pdf ? "/tmp/direct/Article.pdf" : undefined));
    const first = setup([], { connected: false, routes: withPdf, direct });
    expect(await first.route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "fetched", path: "/tmp/direct/Article.pdf", from: withPdf.pdf, route: "The PDF’s own address" });
    expect(direct).toHaveBeenCalledTimes(1);
    // That address gave no PDF: the page is asked next.
    const page = vi.fn(async (url: string) => (url === withPdf.target ? "/tmp/direct/Page.pdf" : undefined));
    const second = setup([], { connected: false, routes: withPdf, direct: page });
    expect(await second.route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "fetched", path: "/tmp/direct/Page.pdf", from: withPdf.target, route: "The page as it is" });
    expect(page.mock.calls.map((c) => c[0])).toEqual([withPdf.pdf, withPdf.target]);
  });

  it("tries Key’s own browser first even with no browser connected or the way turned off", async () => {
    const direct = vi.fn(async () => "/tmp/direct/Article.pdf");
    const none = setup([], { connected: false, routes: wiley, direct });
    expect(await none.route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "fetched", path: "/tmp/direct/Article.pdf", browser: "Key’s own browser" });
    const off = setup([], { settings: { ...DEFAULT_ACCESS, browserRoute: false }, routes: wiley, direct });
    expect(await off.route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "fetched", browser: "Key’s own browser" });
    // The page gave no PDF: then it says that no browser is connected.
    const nothing = vi.fn(async () => undefined);
    const still = setup([], { connected: false, routes: wiley, direct: nothing });
    expect(await still.route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "skipped", reason: "not-connected" });
    expect(nothing).toHaveBeenCalledTimes(1);
    expect(still.fetchPdf).not.toHaveBeenCalled();
  });

  it("fetches through the first route and hands the PDF's file on", async () => {
    const { route, fetchPdf } = setup([ok]);
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toEqual({ status: "fetched", path: "/tmp/a.pdf", from: "https://x/a.pdf", browser: "Google Chrome", route: "Library proxy · LSE", publisher: "elsevier" });
    expect(fetchPdf).toHaveBeenCalledWith(elsevier.routes[0].url, expect.objectContaining({ browser: "chrome", stay: false, waitForPersonMs: 180_000 }));
  });

  it("puts the person's own library proxy (from Zotero) before the ways the host knows", async () => {
    const { route, fetchPdf } = setup([ok], { saved: { url: "https://www-sciencedirect-com.lse.idm.oclc.org/science/article/pii/S1", name: "lse.idm.oclc.org" } });
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "fetched", route: "Library proxy · lse.idm.oclc.org" });
    expect(fetchPdf.mock.calls[0][0]).toBe("https://www-sciencedirect-com.lse.idm.oclc.org/science/article/pii/S1");
  });

  const wiley: AccessRoutes = { target: "https://onlinelibrary.wiley.com/doi/10.1111/x", platform: { id: "wiley", name: "Wiley Online Library" }, routes: [{ kind: "proxy", url: "https://lse.idm.oclc.org/login?url=https://onlinelibrary.wiley.com/doi/10.1111/x", label: "Library proxy · LSE" }], pace: { min: 2, max: 3 } };

  it("tries the page as it is in Key's own browser first, and needs no other browser when that gives the PDF", async () => {
    const direct = vi.fn(async () => "/tmp/direct/Article.pdf");
    const { route, fetchPdf } = setup([ok], { routes: wiley, direct });
    expect(await route.fetch("w", "https://doi.org/10.1111/x")).toEqual({ status: "fetched", path: "/tmp/direct/Article.pdf", from: wiley.target, browser: "Key’s own browser", route: "The page as it is", publisher: "wiley" });
    expect(direct).toHaveBeenCalledWith(wiley.target);
    expect(fetchPdf).not.toHaveBeenCalled();
  });

  it("goes on to the person's browser when Key's own gets no PDF, after the publisher's pause", async () => {
    const direct = vi.fn(async () => undefined);
    const { route, fetchPdf, sleep } = setup([ok], { routes: wiley, direct });
    expect(await route.fetch("w", "https://doi.org/10.1111/x")).toMatchObject({ status: "fetched", browser: "Google Chrome" });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(fetchPdf).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("does not ask a publisher that refuses Key's own browser from it", async () => {
    const direct = vi.fn(async () => "/tmp/never.pdf");
    const { route, fetchPdf } = setup([ok], { direct });
    expect(await route.fetch("w", "https://doi.org/10.1016/x")).toMatchObject({ status: "fetched", browser: "Google Chrome" });
    expect(direct).not.toHaveBeenCalled();
    expect(fetchPdf).toHaveBeenCalledTimes(1);
  });

  it("tries the next route when the page shows no PDF, and at most two", async () => {
    const { route, fetchPdf } = setup([{ ok: false, reason: "no-pdf", detail: "", browser: "chrome" }, { ok: false, reason: "no-pdf", detail: "", browser: "chrome" }, ok]);
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "failed", reason: "no-pdf" });
    expect(fetchPdf).toHaveBeenCalledTimes(2);
    expect(fetchPdf.mock.calls[1][0]).toBe(elsevier.routes[1].url);
  });

  it("spaces fetches from one publisher by the host's pace", async () => {
    const { route, sleep } = setup([ok, ok]);
    await route.fetch("w", "https://doi.org/10.1/x");
    await route.fetch("w", "https://doi.org/10.1/y");
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(5000);
  });

  it("runs one fetch at a time", async () => {
    const order: string[] = [];
    const { route, fetchPdf } = setup([]);
    fetchPdf.mockImplementation(async () => {
      order.push(`start ${order.length}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push("end");
      return ok;
    });
    await Promise.all([route.fetch("w", "https://doi.org/10.1/x"), route.fetch("w", "https://doi.org/10.1/y")]);
    expect(order).toEqual(["start 0", "end", "start 2", "end"]);
  });

  it("lets a request for one article go ahead of a run's waiting items", async () => {
    const order: string[] = [];
    const { route, fetchPdf } = setup([], { routes: wiley });
    fetchPdf.mockImplementation(async (url) => {
      order.push(url);
      await new Promise((r) => setTimeout(r, 5));
      return ok;
    });
    const at = (doi: string) => `https://doi.org/${doi}`;
    const wileyFor = (doi: string) => ({ ...wiley, routes: [{ ...wiley.routes[0], url: `https://onlinelibrary.wiley.com/doi/${doi}` }] });
    (route as unknown as { deps: { routes(args: { url: string }): Promise<AccessRoutes> } }).deps.routes = async ({ url }) => wileyFor(url.slice("https://doi.org/".length));
    const run = ["10.1/a", "10.1/b", "10.1/c"].map((doi) => route.fetch("w", at(doi)));
    await new Promise((r) => setTimeout(r, 1));
    const asked = route.fetch("w", at("10.1/mine"), { interactive: true });
    await Promise.all([...run, asked]);
    // The run's first item was under way; the person's article went next, then the rest.
    expect(order.map((u) => u.split("/doi/")[1])).toEqual(["10.1/a", "10.1/mine", "10.1/b", "10.1/c"]);
  });

  it("has a run's item step aside between its steps, and while it waits for the person", async () => {
    const order: string[] = [];
    let release!: () => void;
    const direct = vi.fn(async (url: string) => void order.push(`direct ${url.includes("mine") ? "mine" : "run"}`));
    const { route, fetchPdf } = setup([], { routes: wiley, direct });
    (route as unknown as { deps: { routes(args: { url: string }): Promise<AccessRoutes> } }).deps.routes = async ({ url }) => ({ ...wiley, target: url.replace("doi.org", "onlinelibrary.wiley.com/doi"), routes: [{ ...wiley.routes[0], url: url.replace("doi.org", "onlinelibrary.wiley.com/doi") }] });
    fetchPdf.mockImplementation(async (url, options) => {
      const mine = url.includes("mine");
      order.push(`browser ${mine ? "mine" : "run"}`);
      if (mine || url.includes("run2")) return ok;
      // The run's first item needs a sign-in: it waits for the person, who first asks for one article.
      options?.onNeedsYou?.({ jobId: "j", what: "sign-in", host: "login.example", browser: { id: "chrome", name: "Google Chrome" } });
      await new Promise<void>((r) => (release = r));
      order.push("run signed in");
      return ok;
    });
    const first = route.fetch("w", "https://doi.org/10.1/run1");
    const second = route.fetch("w", "https://doi.org/10.1/run2");
    await vi.waitFor(() => expect(order).toContain("browser run"));
    // The person's request goes while the run's item waits; the run's next item does not start.
    expect(await route.fetch("w", "https://doi.org/10.1/mine", { interactive: true })).toMatchObject({ status: "fetched" });
    expect(order).toEqual(["direct run", "browser run", "direct mine", "browser mine"]);
    release();
    await first;
    await second;
    expect(order.slice(4)).toEqual(["run signed in", "direct run", "browser run"]);
  });

  it("lets a request for one article skip a publisher's pause once, never twice in a row", async () => {
    const { route, sleep } = setup([ok, ok, ok, ok]);
    await route.fetch("w", "https://doi.org/10.1/x");
    await route.fetch("w", "https://doi.org/10.1/y", { interactive: true });
    expect(sleep).not.toHaveBeenCalled();
    await route.fetch("w", "https://doi.org/10.1/z", { interactive: true });
    expect(sleep).toHaveBeenCalledWith(5000);
    // A run's item always waits.
    await route.fetch("w", "https://doi.org/10.1/w");
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("leaves a publisher alone after a refusal, without a second try", async () => {
    const { route, fetchPdf, advance } = setup([{ ok: false, reason: "refused", detail: "403", host: "www.sciencedirect.com", browser: "chrome" }, ok]);
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "failed", reason: "refused" });
    expect(fetchPdf).toHaveBeenCalledTimes(1);
    expect(await route.fetch("w", "https://doi.org/10.1/y")).toMatchObject({ status: "skipped", reason: "resting" });
    expect(fetchPdf).toHaveBeenCalledTimes(1);
    advance(16 * 60_000);
    expect(await route.fetch("w", "https://doi.org/10.1/z")).toMatchObject({ status: "fetched" });
  });

  it("in a batch, rests a publisher that asks for a sign-in; for one source it waits for the person", async () => {
    const batch = setup([{ ok: false, reason: "needs-you", detail: "", host: "login.lse.example", browser: "chrome" }]);
    expect(await batch.route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "failed", reason: "needs-you", host: "login.lse.example" });
    expect(await batch.route.fetch("w", "https://doi.org/10.1/y")).toMatchObject({ status: "skipped", reason: "resting" });
    batch.route.forget();
    const single = setup([{ ok: false, reason: "needs-you", detail: "", browser: "chrome" }, ok]);
    await single.route.fetch("w", "https://doi.org/10.1/x", { interactive: true });
    expect(single.fetchPdf.mock.calls[0][1]).toMatchObject({ waitForPersonMs: 600_000, stay: true });
    expect(await single.route.fetch("w", "https://doi.org/10.1/y", { interactive: true })).toMatchObject({ status: "fetched" });
  });

  it("tells the person when the tab needs them, and when that is over", async () => {
    const said: unknown[] = [];
    const { route, fetchPdf } = setup([]);
    (route as unknown as { deps: { needsYou(n: unknown): void } }).deps.needsYou = (need) => void said.push(need);
    fetchPdf.mockImplementation(async (_url, options) => {
      options?.onNeedsYou?.({ jobId: "j1", what: "sign-in", host: "login.lse.example", browser: { id: "chrome", name: "Google Chrome" } });
      options?.onNeedsYou?.({ jobId: "j1", what: "page", host: "www.sciencedirect.com", browser: { id: "chrome", name: "Google Chrome" } });
      return ok;
    });
    expect(await route.fetch("w", "https://doi.org/10.1/x", { interactive: true, title: "A paper" })).toMatchObject({ status: "fetched" });
    expect(said).toEqual([
      { jobId: "j1", what: "sign-in", host: "login.lse.example", browser: { id: "chrome", name: "Google Chrome" }, title: "A paper" },
      { jobId: "j1", what: "page", host: "www.sciencedirect.com", browser: { id: "chrome", name: "Google Chrome" }, title: "A paper" },
      { jobId: "j1", over: true },
    ]);
  });

  it("does not try another way after the person was asked and the page still had no PDF", async () => {
    const { route, fetchPdf } = setup([]);
    fetchPdf.mockImplementation(async (_url, options) => {
      options?.onNeedsYou?.({ jobId: "j1", what: "page", host: "x", browser: { id: "chrome", name: "Google Chrome" } });
      return { ok: false, reason: "no-pdf", detail: "", browser: "chrome" };
    });
    expect(await route.fetch("w", "https://doi.org/10.1/x", { interactive: true })).toMatchObject({ status: "failed", reason: "no-pdf" });
    expect(fetchPdf).toHaveBeenCalledTimes(1);
  });

  it("falls back to the page as it is when the host cannot route", async () => {
    const { route, fetchPdf } = setup([ok]);
    (route as unknown as { deps: { routes: () => Promise<never> } }).deps.routes = async () => Promise.reject(Error("host down"));
    expect(await route.fetch("w", "https://publisher.example/a")).toMatchObject({ status: "fetched" });
    expect(fetchPdf.mock.calls[0][0]).toBe("https://publisher.example/a");
  });

  it("says what happened in a sentence", () => {
    expect(browserRouteMessage({ status: "failed", reason: "needs-you", detail: "", browser: "Firefox", host: "login.x.edu" })).toBe("Firefox was asked to sign in at login.x.edu and nobody did. Sign in there, then find the PDF again.");
    expect(browserRouteMessage({ status: "skipped", reason: "off", detail: "" })).toBe("");
  });
});

describe("sanitizeAccess", () => {
  it("has the defaults: 2–3 seconds, 5–7 for Elsevier, the browser route on", () => {
    expect(sanitizeAccess(undefined)).toEqual(DEFAULT_ACCESS);
    expect(DEFAULT_ACCESS.pace).toEqual({ default: [2, 3], publishers: { elsevier: [5, 7] } });
  });
  it("keeps a pause within half a second and two minutes, in order", () => {
    const pace = sanitizeAccess({ pace: { default: [0, 1], publishers: { elsevier: [9, 4], wiley: [1, 999], "bad id!": [1, 2], broken: "x" } } }).pace;
    expect(pace.default).toEqual([0.5, 1]);
    expect(pace.publishers).toEqual({ elsevier: [9, 9], wiley: [1, 120], broken: [2, 3] });
  });
  it("keeps an institution only with its identity and name, and an https logo", () => {
    expect(sanitizeAccess({ institution: { name: "LSE" } }).institution).toBeUndefined();
    expect(sanitizeAccess({ institution: { entityId: "https://lse.ac.uk/idp", name: "LSE", domain: "LSE.ac.uk", logo: "javascript:alert(1)" } }).institution).toEqual({ entityId: "https://lse.ac.uk/idp", name: "LSE", domain: "lse.ac.uk" });
  });
});
