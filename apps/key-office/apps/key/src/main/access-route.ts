// Institutional access for Find PDF: when the library host's open-access chain brings nothing
// (web_search/find_pdf.rs answers "browser": the PDF is behind the publisher's page), the PDF
// is fetched through the person's own browser, where they are signed in to their library and
// the publisher accepts the browser (browser-bridge). The address is routed by the library host
// (key-scholar-access: the library's proxy, else the publisher's institutional sign-in, else
// the page as it is); a saved library proxy of Key's own (Settings › Library access) goes
// first. Fetches from one publisher are spaced (Settings; 2–3 seconds, 5–7 for Elsevier), and a
// publisher that refuses, or asks for the person when nobody is there, is left alone for a
// while. Without a connected browser nothing changes: the page opens in Key's browser as before.
import type { AccessSetting } from "../shared/access";
import type { BrowserBridge, FetchFailure } from "./browser-bridge/bridge";
import { Pacer } from "./browser-bridge/pace";

export interface AccessRoutes {
  /** The address the routes lead to (a DOI's first hop, resolved by the host). */
  target?: string;
  platform?: { id: string; name: string };
  routes: { kind: "proxy" | "saml" | "direct"; url: string; label: string; evidence?: string; loginUrl?: string }[];
  pace: { min: number; max: number };
}
export type BrowserRouteResult =
  /** The PDF, in a temporary folder of its own: the caller keeps a copy and removes the folder. */
  | { status: "fetched"; path: string; from: string; browser: string; route: string; publisher?: string }
  | { status: "skipped" | "failed"; reason: FetchFailure | "off" | "resting"; detail: string; browser?: string; publisher?: string; host?: string };

/** Minutes a publisher is left alone after it refused a fetch, and after it asked for the
 * person during a batch (they sign in, then find again). */
const REST_AFTER_REFUSAL = 15;
const REST_AFTER_NEEDS_YOU = 5;

const hostOf = (url: string | undefined) => {
  try {
    return new URL(url ?? "").hostname.toLowerCase();
  } catch {
    return "";
  }
};

export class AccessRoute {
  private readonly pacer: Pacer;
  /** One fetch at a time: the pauses are between fetches, and a browser is one person's. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly deps: {
      bridge: Pick<BrowserBridge, "connected" | "fetchPdf">;
      settings(): AccessSetting;
      /** The library host's routing (web_access_routes). */
      routes(args: Record<string, unknown>, workspaceId: string): Promise<AccessRoutes>;
      /** The address through a saved library proxy of Key's, when one covers its site. */
      savedProxy(url: string): { url: string; name: string } | undefined;
      pacer?: Pacer;
      sleep?(ms: number): Promise<void>;
    },
  ) {
    this.pacer = deps.pacer ?? new Pacer();
  }

  /** Whether a PDF would be fetched through a browser right now. */
  available() {
    const settings = this.deps.settings();
    return settings.browserRoute && !!this.deps.bridge.connected(settings.browser);
  }
  /** Asks every publisher again (the person signed in meanwhile, say). */
  forget() {
    this.pacer.clear();
  }

  /** The PDF of the article whose page is at `landing`, through the connected browser.
   * `interactive`: the person asked for this one article and is there to sign in if needed. */
  fetch(workspaceId: string, landing: string, options: { interactive?: boolean } = {}): Promise<BrowserRouteResult> {
    const run = this.chain.then(() => this.fetchNow(workspaceId, landing, options));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async fetchNow(workspaceId: string, landing: string, options: { interactive?: boolean }): Promise<BrowserRouteResult> {
    const settings = this.deps.settings();
    const browser = settings.browserRoute ? this.deps.bridge.connected(settings.browser) : undefined;
    if (!browser) return { status: "skipped", reason: settings.browserRoute ? "not-connected" : "off", detail: "No browser is connected" };
    const institution = settings.institution;
    const found = await this.deps
      .routes({ url: landing, ...(institution ? { institution: { entityId: institution.entityId, name: institution.name, domain: institution.domain } } : {}), pace: settings.pace }, workspaceId)
      .catch((): AccessRoutes => ({ routes: [{ kind: "direct", url: landing, label: "The page as it is" }], pace: { min: settings.pace.default[0], max: settings.pace.default[1] } }));
    const target = found.target ?? landing;
    const publisher = found.platform?.id ?? (hostOf(target) || "unknown");
    const resting = this.pacer.restingBecause(publisher);
    if (resting) return { status: "skipped", reason: "resting", detail: resting, browser: browser.name, publisher };

    // Key's own saved proxy first, then the host's routes; the same address is tried once.
    const saved = this.deps.savedProxy(target);
    const routes = [...(saved ? [{ kind: "proxy" as const, url: saved.url, label: `Library proxy · ${saved.name}` }] : []), ...found.routes].filter((route, index, all) => /^https:\/\//i.test(route.url) && all.findIndex((r) => r.url === route.url) === index);
    let last: BrowserRouteResult = { status: "failed", reason: "no-pdf", detail: "No way to the article was found", browser: browser.name, publisher };
    // Two ways at most: a page that shows no PDF through the proxy may show it after the
    // publisher's own sign-in. A refusal, a sign-in or a check ends it: not a second try.
    for (const route of routes.slice(0, 2)) {
      const wait = this.pacer.wait(publisher);
      if (wait) await (this.deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
      const result = await this.deps.bridge.fetchPdf(route.url, { browser: browser.id, waitForPersonMs: options.interactive ? 4 * 60_000 : 0, timeoutMs: 90_000 });
      this.pacer.done(publisher, found.pace);
      if (result.ok) return { status: "fetched", path: result.path, from: result.from, browser: browser.name, route: route.label, publisher };
      last = { status: "failed", reason: result.reason, detail: result.detail, browser: browser.name, publisher, host: result.host };
      if (result.reason === "refused") this.pacer.rest(publisher, REST_AFTER_REFUSAL, `${found.platform?.name ?? publisher} refused a request a moment ago; Key asks it again later`);
      else if (result.reason === "needs-you" && !options.interactive) this.pacer.rest(publisher, REST_AFTER_NEEDS_YOU, `${browser.name} has to be signed in at ${result.host || "your library"} first`);
      if (result.reason !== "no-pdf") break;
    }
    return last;
  }
}

/** One sentence for the person about a fetch that brought no PDF. */
export function browserRouteMessage(result: Exclude<BrowserRouteResult, { status: "fetched" }>) {
  const browser = result.browser ?? "Your browser";
  switch (result.reason) {
    case "needs-you":
      return `${browser} is asked to sign in${result.host ? ` at ${result.host}` : ""}. Sign in there, then find the PDF again.`;
    case "refused":
      return `The publisher refused ${browser}'s request. Key leaves it alone for a while.`;
    case "resting":
      return result.detail;
    case "no-pdf":
      return `The publisher's page shows no PDF to ${browser}: your library may not subscribe to it.`;
    case "timeout":
      return `${browser} did not bring the PDF in time.`;
    case "closed":
      return "The tab was closed before the PDF arrived.";
    default:
      return "";
  }
}
