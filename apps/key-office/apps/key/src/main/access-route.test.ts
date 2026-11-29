import { describe, expect, it, vi } from "vitest";
import { AccessRoute, browserRouteMessage, type AccessRoutes } from "./access-route";
import { DEFAULT_ACCESS, sanitizeAccess, type AccessSetting } from "../shared/access";
import type { FetchOptions, FetchResult, PairedBrowser } from "./browser-bridge/bridge";
import { Pacer } from "./browser-bridge/pace";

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

function setup(answers: FetchResult[], over: Partial<{ settings: AccessSetting; connected: boolean; routes: AccessRoutes; saved: { url: string; name: string } }> = {}) {
  let now = 0;
  const pacer = new Pacer(() => now, () => 0);
  const fetchPdf = vi.fn(async (_url: string, _options?: FetchOptions) => answers.shift() ?? ({ ok: false, reason: "failed", detail: "none left" } as FetchResult));
  const sleep = vi.fn(async (ms: number) => void (now += ms));
  const route = new AccessRoute({
    bridge: { connected: (): PairedBrowser | undefined => (over.connected === false ? undefined : { id: "chrome", name: "Google Chrome", token: "t", pairedAt: 0 }), fetchPdf },
    settings: () => over.settings ?? DEFAULT_ACCESS,
    routes: async () => over.routes ?? elsevier,
    savedProxy: () => over.saved,
    pacer,
    sleep,
  });
  return { route, fetchPdf, sleep, advance: (ms: number) => void (now += ms) };
}

describe("AccessRoute", () => {
  it("does nothing without a connected browser, or when turned off", async () => {
    const none = setup([], { connected: false });
    expect(none.route.available()).toBe(false);
    expect(await none.route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "skipped", reason: "not-connected" });
    const off = setup([], { settings: { ...DEFAULT_ACCESS, browserRoute: false } });
    expect(off.route.available()).toBe(false);
    expect(await off.route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "skipped", reason: "off" });
    expect(off.fetchPdf).not.toHaveBeenCalled();
  });

  it("fetches through the first route and hands the PDF's file on", async () => {
    const { route, fetchPdf } = setup([ok]);
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toEqual({ status: "fetched", path: "/tmp/a.pdf", from: "https://x/a.pdf", browser: "Google Chrome", route: "Library proxy · LSE", publisher: "elsevier" });
    expect(fetchPdf).toHaveBeenCalledWith(elsevier.routes[0].url, expect.objectContaining({ browser: "chrome", waitForPersonMs: 0 }));
  });

  it("puts Key's own saved proxy first", async () => {
    const { route, fetchPdf } = setup([ok], { saved: { url: "https://www-sciencedirect-com.lse.idm.oclc.org/science/article/pii/S1", name: "lse.idm.oclc.org" } });
    expect(await route.fetch("w", "https://doi.org/10.1/x")).toMatchObject({ status: "fetched", route: "Library proxy · lse.idm.oclc.org" });
    expect(fetchPdf.mock.calls[0][0]).toBe("https://www-sciencedirect-com.lse.idm.oclc.org/science/article/pii/S1");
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
    expect(single.fetchPdf.mock.calls[0][1]).toMatchObject({ waitForPersonMs: 240_000 });
    expect(await single.route.fetch("w", "https://doi.org/10.1/y", { interactive: true })).toMatchObject({ status: "fetched" });
  });

  it("falls back to the page as it is when the host cannot route", async () => {
    const { route, fetchPdf } = setup([ok]);
    (route as unknown as { deps: { routes: () => Promise<never> } }).deps.routes = async () => Promise.reject(Error("host down"));
    expect(await route.fetch("w", "https://publisher.example/a")).toMatchObject({ status: "fetched" });
    expect(fetchPdf.mock.calls[0][0]).toBe("https://publisher.example/a");
  });

  it("says what happened in a sentence", () => {
    expect(browserRouteMessage({ status: "failed", reason: "needs-you", detail: "", browser: "Firefox", host: "login.x.edu" })).toBe("Firefox is asked to sign in at login.x.edu. Sign in there, then find the PDF again.");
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
