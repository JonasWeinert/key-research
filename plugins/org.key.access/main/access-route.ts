// Institutional access for Find PDF: when the library host's open-access chain brings nothing
// (web_search/find_pdf.rs answers "browser": the PDF is behind the publisher's page), the PDF
// is fetched through the person's own browser, where they are signed in to their library and
// the publisher accepts the browser (browser-bridge). The address is routed by the library host
// (key-scholar-access: the library's proxy, else the publisher's institutional sign-in, else
// the page as it is); a library proxy the person has themselves (imported from Zotero) goes
// first. Before any of that, and whether or not a browser is connected, Key's own browser tries
// the page as it is, off screen, through no proxy and no sign-in: on the library's network
// (and for what is open after all) that is all it takes. Fetches from one publisher are spaced (Settings; 2–3 seconds, 5–7 for Elsevier), and a
// publisher that refuses, or asks for the person when nobody is there, is left alone for a
// while. Without a connected browser the answer says so ("not-connected": the extension is
// offered) and the page opens in Key's browser as before. One fetch holds the browser at a time,
// and a request for one article goes ahead of a run over many (`Turns`).
import type { AccessSetting } from "../../../apps/key-office/apps/key/src/shared/access";
import type { BridgeConnection, FetchFailure, PersonNeeded } from "../../org.key.browser-bridge/main/api";
import { Pacer } from "./access-pace";

export interface AccessRoutes {
  /** The address the routes lead to (a DOI's first hop, resolved by the host). */
  target?: string;
  platform?: { id: string; name: string };
  /** The article's PDF itself, where its site's addresses give it (key-scholar-access). */
  pdf?: string;
  routes: { kind: "proxy" | "saml" | "direct"; url: string; label: string; evidence?: string; loginUrl?: string }[];
  pace: { min: number; max: number };
}
export type BrowserRouteResult =
  /** The PDF, in a temporary folder of its own: the caller keeps a copy and removes the folder. */
  | { status: "fetched"; path: string; from: string; browser: string; route: string; publisher?: string }
  /** `page`: the article's page as the person's browser showed it (see FetchResult). */
  | { status: "skipped" | "failed"; reason: FetchFailure | "off" | "resting"; detail: string; browser?: string; publisher?: string; host?: string; page?: { path: string; url: string } };

/** Minutes a publisher is left alone after it refused a fetch, and after it asked for the
 * person during a batch (they sign in, then find again). */
const REST_AFTER_REFUSAL = 15;
const REST_AFTER_NEEDS_YOU = 5;
/** How long a fetch waits for the person in their browser. */
const WAIT_FOR_ONE = 10 * 60_000;
const WAIT_IN_A_RUN = 3 * 60_000;
/** Publishers that refuse Key's own browser whatever the network (docs/institutional-access.md):
 * not asked from it, so each article costs them one request, not two. */
const REFUSES_KEY = new Set(["elsevier"]);

const hostOf = (url: string | undefined) => {
  try {
    return new URL(url ?? "").hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** Whose turn it is with the browser: one fetch at a time (the pauses are between fetches, and a
 * browser is one person's), the person's first. A request for one article goes ahead of a run's
 * waiting items; a run's item steps aside between its steps while one is waiting, and while it
 * waits for the person in their browser it lets one go ahead (no other item of the run starts). */
class Turns {
  private held = false;
  /** Run items waiting for the person, the turn given up meanwhile. */
  private away = 0;
  private readonly one: (() => void)[] = [];
  private readonly many: (() => void)[] = [];
  oneWaiting() {
    return this.one.length > 0;
  }
  take(interactive: boolean, front = false): Promise<void> {
    return new Promise((resolve) => {
      const list = interactive ? this.one : this.many;
      if (front) list.unshift(resolve);
      else list.push(resolve);
      this.next();
    });
  }
  give() {
    this.held = false;
    this.next();
  }
  stepAway() {
    this.away++;
    this.give();
  }
  back() {
    this.away--;
    this.next();
  }
  private next() {
    if (this.held) return;
    const go = this.one.shift() ?? (this.away === 0 ? this.many.shift() : undefined);
    if (!go) return;
    this.held = true;
    go();
  }
}
/** One fetch's hold on its turn. */
type Turn = { held: boolean; away: boolean; interactive: boolean };

export class AccessRoute {
  private readonly pacer: Pacer;
  private readonly turns = new Turns();
  /** Publishers whose pause a request for one article skipped: the next one waits it out. */
  private readonly hurried = new Set<string>();

  constructor(
    private readonly deps: {
      bridge: Pick<BridgeConnection, "connected" | "fetchPdf">;
      settings(): AccessSetting;
      /** The library host's routing (web_access_routes). */
      routes(args: Record<string, unknown>, workspaceId: string): Promise<AccessRoutes>;
      /** The address through a library proxy the person has themselves (from Zotero), when one
       * covers its site: it goes before the ways the host knows. */
      savedProxy?(url: string): { url: string; name: string } | undefined;
      /** Key's own browser, off screen: the PDF at `url` when the page gives it as it is (on
       * campus, or open after all), in a temporary folder of its own; nothing otherwise. */
      direct?(url: string): Promise<string | undefined>;
      /** A fetch waits for the person in their browser (to sign in, pass a check, click through
       * to the PDF): Key says so, with the way to that tab. `over`: it no longer waits. */
      needsYou?(need: (PersonNeeded & { title: string }) | { jobId: string; over: true }): void;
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
  async fetch(workspaceId: string, landing: string, options: { interactive?: boolean; title?: string } = {}): Promise<BrowserRouteResult> {
    const turn: Turn = { held: false, away: false, interactive: !!options.interactive };
    await this.turns.take(turn.interactive);
    turn.held = true;
    try {
      return await this.fetchNow(workspaceId, landing, options, turn);
    } finally {
      if (turn.held) this.turns.give();
      if (turn.away) this.turns.back();
    }
  }

  /** A run's item between two steps: a request for one article that waits goes first. */
  private async stepAside(turn: Turn) {
    if (turn.interactive || !turn.held || !this.turns.oneWaiting()) return;
    turn.held = false;
    this.turns.give();
    await this.turns.take(false, true);
    turn.held = true;
  }
  /** The pause before the next fetch from `publisher`. A request for one article may skip it
   * once; the one after waits it out, so no host is asked twice in a hurry. */
  private async pace(publisher: string, turn: Turn) {
    await this.stepAside(turn);
    const wait = this.pacer.wait(publisher);
    if (!wait) return void this.hurried.delete(publisher);
    if (turn.interactive && !this.hurried.has(publisher)) return void this.hurried.add(publisher);
    await (this.deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
  }

  private async fetchNow(workspaceId: string, landing: string, options: { interactive?: boolean; title?: string }, turn: Turn): Promise<BrowserRouteResult> {
    const settings = this.deps.settings();
    const browser = settings.browserRoute ? this.deps.bridge.connected(settings.browser) : undefined;
    const institution = settings.institution;
    const found = await this.deps
      .routes({ url: landing, ...(institution ? { institution: { entityId: institution.entityId, name: institution.name, domain: institution.domain } } : {}), pace: settings.pace }, workspaceId)
      .catch((): AccessRoutes => ({ routes: [{ kind: "direct", url: landing, label: "The page as it is" }], pace: { min: settings.pace.default[0], max: settings.pace.default[1] } }));
    const target = found.target ?? landing;
    // The article asked for, when it was asked for by its DOI.
    const doi = /^https?:\/\/(?:dx\.)?doi\.org\/(10\.[^?#]+)/i.exec(landing)?.[1];
    const publisher = found.platform?.id ?? (hostOf(target) || "unknown");
    const resting = this.pacer.restingBecause(publisher);
    if (resting) return { status: "skipped", reason: "resting", detail: resting, browser: browser?.name, publisher };

    // First Key's own browser, without anyone's sign-in: on the library's network (and for
    // what is open after all) the page gives its PDF as it is, and no other browser is needed.
    // Not where the publisher refuses Key's browser outright.
    if (this.deps.direct && !REFUSES_KEY.has(publisher)) {
      // The PDF's own address first, where the site's addresses give it, then the page.
      for (const address of [...new Set([found.pdf, target].filter((a): a is string => !!a))]) {
        await this.pace(publisher, turn);
        const path = await this.deps.direct(address).catch(() => undefined);
        this.pacer.done(publisher, found.pace);
        if (path) return { status: "fetched", path, from: address, browser: "Key’s own browser", route: address === target ? "The page as it is" : "The PDF’s own address", publisher };
      }
    }
    // No browser with Key's extension to go on with (or the person turned that way off).
    if (!browser) return { status: "skipped", reason: settings.browserRoute ? "not-connected" : "off", detail: "No browser is connected", publisher };
    // Then the person's browser: their own library proxy (from Zotero) first, then the host's
    // ways in its order; the same address is tried once.
    const saved = this.deps.savedProxy?.(target);
    const routes = [...(saved ? [{ kind: "proxy" as const, url: saved.url, label: `Library proxy · ${saved.name}` }] : []), ...found.routes].filter((route, index, all) => /^https:\/\//i.test(route.url) && all.findIndex((r) => r.url === route.url) === index);
    let last: BrowserRouteResult = { status: "failed", reason: "no-pdf", detail: "No way to the article was found", browser: browser.name, publisher };
    // Two ways at most: a page that shows no PDF through the proxy may show it after the
    // publisher's own sign-in. A refusal, a sign-in or a check ends it: not a second try.
    for (const route of routes.slice(0, 2)) {
      await this.pace(publisher, turn);
      // The person is told when the tab needs them and taken there on request. For one article
      // they asked for, it waits ten minutes, also on a page they have to click through; in a
      // run over many, three minutes for a sign-in or a check (the run goes on after it).
      const waiting = new Set<string>();
      const result = await this.deps.bridge.fetchPdf(route.url, {
        browser: browser.id,
        // The page first (it sets up the session), then the PDF's own address if the page
        // points to none.
        pdf: found.pdf,
        title: options.title,
        doi,
        stay: !!options.interactive,
        waitForPersonMs: options.interactive ? WAIT_FOR_ONE : WAIT_IN_A_RUN,
        timeoutMs: 90_000,
        onNeedsYou: (need) => {
          waiting.add(need.jobId);
          // A run's item waiting for the person: a request for one article goes meanwhile.
          if (!turn.interactive && turn.held) {
            turn.held = false;
            turn.away = true;
            this.turns.stepAway();
          }
          this.deps.needsYou?.({ ...need, title: options.title ?? "" });
        },
      });
      for (const jobId of waiting) this.deps.needsYou?.({ jobId, over: true });
      this.pacer.done(publisher, found.pace);
      if (result.ok) return { status: "fetched", path: result.path, from: result.from, browser: browser.name, route: route.label, publisher };
      last = { status: "failed", reason: result.reason, detail: result.detail, browser: browser.name, publisher, host: result.host, page: result.page ?? (last.status === "failed" ? last.page : undefined) };
      if (result.reason === "refused") this.pacer.rest(publisher, REST_AFTER_REFUSAL, `${found.platform?.name ?? publisher} refused a request a moment ago; Key asks it again later`);
      else if (result.reason === "needs-you" && !options.interactive) this.pacer.rest(publisher, REST_AFTER_NEEDS_YOU, `${browser.name} has to be signed in at ${result.host || "your library"} first`);
      // Another way only after a page that plainly had no PDF; not after the person was asked.
      if (result.reason !== "no-pdf" || waiting.size) break;
    }
    return last;
  }
}

/** One sentence for the person about a fetch that brought no PDF. */
export function browserRouteMessage(result: Exclude<BrowserRouteResult, { status: "fetched" }>) {
  const browser = result.browser ?? "Your browser";
  switch (result.reason) {
    case "needs-you":
      return `${browser} was asked to sign in${result.host ? ` at ${result.host}` : ""} and nobody did. Sign in there, then find the PDF again.`;
    case "refused":
      return `The publisher refused ${browser}'s request. Key leaves it alone for a while.`;
    case "resting":
      return result.detail;
    case "no-pdf":
      return result.page
        ? `The publisher's page shows no PDF to ${browser}: your library may not subscribe to it. Key saved the page; if you can see the PDF there, open it yourself.`
        : `The publisher's page shows no PDF to ${browser}: your library may not subscribe to it.`;
    case "timeout":
      return `${browser} did not bring the PDF in time.`;
    case "closed":
      return "The tab was closed before the PDF arrived.";
    default:
      return "";
  }
}
