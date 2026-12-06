// Sign-ins in Key's browser tabs. Two cases, and only these:
// - A linked web project (an Overleaf project kept as a workspace item, OwnedView.link): the
//   person may bring the sign-in they have in their own browser over ("Use your … sign-in", after
//   seeing which cookies, cookie-import.ts). Signing out there drops only Key's copy, so their
//   browser stays signed in. Google's sign-ins are never carried over (mayCarryOverSignIn).
// - Any other tab that needs a sign-in (a sign-in service, a site's login page, a 401/403):
//   Key does not sign in itself. "Open in <browser>" hands the page to the person's own browser
//   through the browser extension (org.key.browser-bridge), where they are signed in; what it
//   gets there (the PDF, else the page) comes back and opens in Key (shell-main's capture).
import { app, dialog, shell, type BaseWindow, type WebContents } from "electron";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isIdentityUrl, isLogoutUrl, isSiteLoginUrl, mayCarryOverSignIn, signInEntry, type Hop } from "./sign-in-entry";
import { browserSession, onBeforeRequest } from "./profile";
import { browserOfAppName, chromiumKey, decrypt, electronCookie, findCookies, keychainPassword, knownBrowsers, locateCookies, needsKeychain, siteHost, summarize, type BrowserId, type BrowserInfo } from "./cookie-import";

export type SignInBrowser = "default" | BrowserId;
export interface SignInSettings {
  /** The browser a linked project's sign-in is brought over from ("default": the system's). */
  browser: SignInBrowser;
}
/** What the bar shows about a sign-in. */
export interface SignInBar {
  /** The sign-in went to the person's browser: bring it back once it is done there. */
  handoff?: { browser: string; site: string };
  /** Sites whose sign-in was just brought over. */
  imported?: { browser: string; sites: number; names?: string[] };
  /** A linked project's site wants a sign-in: the one in the person's browser can come over. */
  bring?: { browser: string; site: string };
  /** Signed out in Key only: the browser the sign-in came from stays signed in. */
  signedOutHere?: { browser: string; site: string };
  /** A sign-in was brought over, but the site still wants one: not signed in there either. */
  notSignedIn?: { browser: string; site: string };
  /** A page that needs a sign-in, in an ordinary tab: it opens in the person's browser (through
   * the extension) and what it gets there comes back to Key. */
  capture?: { browser: string; site: string; state: "offer" | "busy" | "failed"; problem?: string };
}
export type SignInOp = "signin-import" | "signin-bring" | "signin-in-browser" | "signin-cancel" | "signin-dismiss" | "signin-capture";

/** Gets the page in the person's own browser and shows what came back in Key: answers a problem
 * to show, or nothing when it is open in Key. `browser()` names the browser it goes to. */
export interface Capture {
  browser(): string | undefined;
  run(contents: WebContents, url: string, title: string): Promise<string | undefined>;
}

const BUNDLE: Record<BrowserId, string> = {
  chrome: "com.google.Chrome",
  edge: "com.microsoft.edgemac",
  brave: "com.brave.Browser",
  arc: "company.thebrowser.Browser",
  vivaldi: "com.vivaldi.Vivaldi",
  chromium: "org.chromium.Chromium",
  firefox: "org.mozilla.firefox",
  safari: "com.apple.Safari",
};
const TRAIL_MS = 20 * 60_000;

interface Tab {
  contents: WebContents;
  changed(): void;
  window(): BaseWindow | undefined;
  /** A linked web project (an Overleaf project item). */
  linked: boolean;
  /** Main-frame addresses the tab went through (navigations and redirects), oldest first. */
  trail: Hop[];
  /** The page that opened this tab (a sign-in in a new tab or popup). */
  opener?: string;
  /** When the current page was shown. */
  shownAt?: number;
  handoff?: { browser?: BrowserInfo; appName: string; url: string; hosts: string[] };
  imported?: { browser: string; sites: number; names?: string[] };
  /** The page shown now answered 401 or 403: the site wants someone signed in. */
  refused?: boolean;
  /** A sign-in was just brought over for `site`: the site asking for one again before `until`
   * means it did not take. */
  bringCheck?: { site: string; browser: string; until: number };
  notSignedIn?: { browser: string; site: string; url: string };
  /** The page signed out of a site whose sign-in is shared with the person's browser: Key
   * dropped its own copy instead, and the browser stays signed in. */
  signedOutHere?: { browser: string; site: string; at: number };
  capture?: { state: "busy" | "failed"; problem?: string; url: string };
}

/** Sites whose sign-in was brought over from a browser, and from which: Key's browser shares
 * that browser's session there. Kept in Key's data folder (sign-in-hosts.json). */
export class SignInHosts {
  private shared: Record<string, string> = {};
  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      for (const [site, browser] of Object.entries(raw?.shared ?? {})) if (typeof browser === "string") this.shared[site] = browser;
    } catch {
      /* none yet */
    }
  }
  noteShared(sites: string[], browser: string) {
    for (const site of sites) this.shared[site.replace(/^\./, "")] = browser;
    void this.save();
  }
  /** The brought-over sites `host` belongs to, and the browser they came from. */
  sharedFor(host: string) {
    const sites = Object.keys(this.shared).filter((site) => host === site || host.endsWith(`.${site}`));
    return sites.length ? { sites, browser: this.shared[sites[0]] } : undefined;
  }
  forgetShared(sites: string[]) {
    for (const site of sites) delete this.shared[site];
    void this.save();
  }
  clear() {
    this.shared = {};
    void this.save();
  }
  private async save() {
    await mkdir(dirname(this.file), { recursive: true }).catch(() => undefined);
    await writeFile(this.file, JSON.stringify({ shared: this.shared }, null, 2), { mode: 0o600 }).catch(() => undefined);
  }
}

export class SignInService {
  private tabs = new Map<number, Tab>();
  private hostsStore?: SignInHosts;
  constructor(
    private readonly settings: () => SignInSettings,
    private readonly capture?: Capture,
  ) {}

  private get hosts() {
    return (this.hostsStore ??= new SignInHosts(join(app.getPath("userData"), "sign-in-hosts.json")));
  }

  /** Watches the browser profile's sign-outs; once, at startup. */
  install() {
    // Signing out of a site whose sign-in came from the person's browser would end that
    // browser's session too (they share it): Key drops only its own copy and stays out.
    onBeforeRequest((details) => {
      if (details.webContentsId === undefined || (details.resourceType !== "mainFrame" && details.resourceType !== "xhr") || !isLogoutUrl(details.url)) return undefined;
      const tab = this.tabs.get(details.webContentsId);
      const host = siteHost(details.url);
      const shared = tab && host ? this.hosts.sharedFor(host) : undefined;
      if (!tab || !shared) return undefined;
      return this.signOutHere(tab, shared, details.resourceType === "mainFrame");
    });
  }

  attach(contents: WebContents, hooks: { changed(): void; window(): BaseWindow | undefined; initialUrl?: string; openerUrl?: string; linked?: boolean }) {
    const tab: Tab = { contents, changed: hooks.changed, window: hooks.window, linked: !!hooks.linked, trail: [] };
    if (hooks.openerUrl && /^https?:/i.test(hooks.openerUrl)) tab.opener = hooks.openerUrl;
    this.tabs.set(contents.id, tab);
    const push = (url: string, committed = false, redirect = false) => {
      if (!/^https?:/i.test(url)) return;
      const now = Date.now();
      tab.trail = [...tab.trail.filter((h) => now - h.at < TRAIL_MS), { url, at: now, committed, ...(redirect ? { redirect } : {}) }].slice(-40);
    };
    if (hooks.initialUrl) push(hooks.initialUrl);
    contents.on("did-start-navigation", (event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      const last = tab.trail.at(-1);
      // How long the page before was shown: a page left at once is a step on the way.
      if (last?.committed && last.dwell === undefined && tab.shownAt) last.dwell = Date.now() - tab.shownAt;
      if (!(last && !last.committed && last.url === event.url)) push(event.url);
      const shown = !!tab.imported || tab.capture?.state === "failed";
      tab.imported = undefined;
      if (tab.capture?.state === "failed") tab.capture = undefined;
      // The note about signing out here stays for the page that follows it.
      if (tab.signedOutHere && Date.now() - tab.signedOutHere.at > 5000) tab.signedOutHere = undefined;
      if (shown) tab.changed();
    });
    contents.on("did-redirect-navigation", (event) => event.isMainFrame && push(event.url, false, true));
    contents.on("did-navigate", (_event, url, code) => {
      const hop = [...tab.trail].reverse().find((h) => h.url === url && !h.committed);
      if (hop) hop.committed = true;
      else push(url, true);
      tab.shownAt = Date.now();
      tab.refused = code === 401 || code === 403;
      const wantsSignIn = tab.refused || isSiteLoginUrl(url);
      const check = tab.bringCheck;
      if (check && Date.now() < check.until && wantsSignIn && siteHost(url) === check.site) {
        tab.bringCheck = undefined;
        tab.imported = undefined;
        tab.notSignedIn = { browser: check.browser, site: check.site, url };
      } else if (!wantsSignIn && tab.notSignedIn) tab.notSignedIn = undefined;
      tab.changed();
    });
    contents.once("destroyed", () => this.tabs.delete(contents.id));
  }

  /** Whether the tab's page wants a sign-in now: a sign-in service, the site's own sign-in
   * page, or a page the site refused without one. */
  private wantsSignIn(tab: Tab) {
    const url = tab.contents.getURL();
    return !!siteHost(url) && (tab.refused || isSiteLoginUrl(url) || isIdentityUrl(url));
  }

  barState(contents: WebContents | undefined): SignInBar | undefined {
    const tab = contents && this.tabs.get(contents.id);
    if (!tab) return undefined;
    const url = contents.getURL();
    if (!tab.linked) {
      const browser = this.capture?.browser();
      if (tab.capture) return { capture: { browser: browser ?? this.homeBrowser().appName, site: siteHost(tab.capture.url) ?? "", state: tab.capture.state, problem: tab.capture.problem } };
      if (this.capture && this.wantsSignIn(tab)) return { capture: { browser: browser ?? this.homeBrowser().appName, site: siteHost(this.captureTarget(tab)) ?? "", state: "offer" } };
      return undefined;
    }
    if (tab.handoff) return { handoff: { browser: tab.handoff.appName, site: siteHost(tab.handoff.url) ?? "" } };
    if (tab.signedOutHere) return { signedOutHere: { browser: tab.signedOutHere.browser, site: tab.signedOutHere.site } };
    if (tab.notSignedIn) return { notSignedIn: { browser: tab.notSignedIn.browser, site: tab.notSignedIn.site } };
    if (tab.imported) return { imported: tab.imported };
    const home = this.homeBrowser();
    const here = siteHost(url) ?? "";
    if (home.browser && mayCarryOverSignIn(here) && (tab.refused || isSiteLoginUrl(url))) return { bring: { browser: home.appName, site: here } };
    return undefined;
  }

  /** Settings › Clear browsing data: no site shares a sign-in with a browser any more. */
  forget() {
    this.hosts.clear();
  }

  async op(contents: WebContents, op: SignInOp) {
    const tab = this.tabs.get(contents.id);
    if (!tab) return;
    if (op === "signin-dismiss") {
      tab.imported = undefined;
      tab.notSignedIn = undefined;
      tab.signedOutHere = undefined;
      tab.capture = undefined;
    } else if (op === "signin-cancel") tab.handoff = undefined;
    else if (op === "signin-import") await this.importSignIn(tab);
    else if (op === "signin-bring") await this.bringSignIn(tab);
    else if (op === "signin-in-browser") await this.signInInBrowser(tab);
    else if (op === "signin-capture") await this.captureInBrowser(tab);
    tab.changed();
  }

  /** The page the tab was going to before a sign-in got in the way (never a sign-in page's own
   * address: its one-time request is bound to Key's browser). */
  private captureTarget(tab: Tab) {
    const url = tab.contents.getURL();
    if (tab.refused && !isIdentityUrl(url)) return url;
    if (isSiteLoginUrl(url)) {
      const site = siteHost(url);
      const before = [...tab.trail].reverse().find((hop) => siteHost(hop.url) === site && !isSiteLoginUrl(hop.url));
      return before?.url ?? returnTarget(url) ?? url;
    }
    return signInEntry(tab.trail, tab.opener) ?? tab.opener ?? url;
  }

  /** "Open in <browser>": the page goes to the person's browser, signed in there; what comes back
   * (the PDF, else the page) opens in Key. */
  private async captureInBrowser(tab: Tab) {
    if (!this.capture || tab.capture?.state === "busy") return;
    const url = this.captureTarget(tab);
    tab.capture = { state: "busy", url };
    tab.changed();
    const problem = await this.capture.run(tab.contents, url, tab.contents.getTitle()).catch((error: Error) => error.message);
    if (tab.contents.isDestroyed()) return;
    tab.capture = problem ? { state: "failed", problem, url } : undefined;
  }

  /** The browser the person uses (the chosen one, else the system's default browser). */
  private homeBrowser(): { browser?: BrowserInfo; appName: string } {
    const chosen = this.settings().browser;
    const appName = (app.getApplicationNameForProtocol("https://") || "your browser").replace(/\.app$/, "");
    const id = chosen !== "default" ? chosen : browserOfAppName(appName);
    const browser = knownBrowsers().find((b) => b.id === id);
    return { browser, appName: browser?.name ?? appName };
  }

  /** "Use your … sign-in" on a linked project's sign-in page: the person is signed in to the site
   * in their browser already, so its cookies come over (importSignIn shows which first) and the
   * project opens again. */
  private async bringSignIn(tab: Tab) {
    if (!tab.linked) return;
    const { browser, appName } = this.homeBrowser();
    const current = tab.contents.getURL();
    const site = siteHost(current);
    if (!site || !mayCarryOverSignIn(site)) return;
    // Where the tab was going before the site sent it to its sign-in page (Overleaf's
    // /project/… → /login?redir=…), else the site's home page.
    const before = [...tab.trail].reverse().find((hop) => siteHost(hop.url) === site && !isSiteLoginUrl(hop.url));
    const back = before?.url ?? returnTarget(current) ?? `${new URL(current).origin}/`;
    tab.handoff = { browser, appName, url: back, hosts: [site] };
    const result = await this.importSignIn(tab, { quiet: true });
    if (tab.handoff?.url === back) tab.handoff = undefined;
    // Nothing of the site's in that browser: sign in there first.
    if (result === "none") tab.notSignedIn = { browser: appName, site, url: back };
  }

  /** Signs the tab's site out in Key only: Key's cookies for the shared sites go (the server's
   * session, which the person's browser still uses, is left alone), and the site's home page
   * loads signed out. A page's sign-out goes there instead, a script's is cancelled. */
  private async signOutHere(tab: Tab, shared: { sites: string[]; browser: string }, mainFrame: boolean): Promise<Electron.CallbackResponse> {
    const ses = browserSession();
    const page = siteHost(tab.contents.getURL()) ?? shared.sites[0];
    for (const site of shared.sites) {
      const cookies = await ses.cookies.get({ domain: site }).catch(() => []);
      for (const c of cookies) {
        const host = (c.domain ?? site).replace(/^\./, "");
        await ses.cookies.remove(`${c.secure ? "https" : "http"}://${host}${c.path || "/"}`, c.name).catch(() => undefined);
      }
    }
    await ses.cookies.flushStore().catch(() => undefined);
    this.hosts.forgetShared(shared.sites);
    tab.signedOutHere = { browser: shared.browser, site: page, at: Date.now() };
    tab.changed();
    const home = `https://${page}/`;
    if (mainFrame) return { redirectURL: home };
    setTimeout(() => !tab.contents.isDestroyed() && void tab.contents.loadURL(home).catch(() => undefined), 0);
    return { cancel: true };
  }

  /** "Sign in in <browser>…": the site's sign-in page opens in the person's browser; the bar then
   * waits ("Finish in <browser>, then Bring sign-in over"). */
  private async signInInBrowser(tab: Tab) {
    const failed = tab.notSignedIn;
    if (!failed) return;
    const { browser, appName } = this.homeBrowser();
    const site = failed.site;
    const login = [...tab.trail].reverse().find((hop) => siteHost(hop.url) === site && isSiteLoginUrl(hop.url))?.url;
    const back = [...tab.trail].reverse().find((hop) => siteHost(hop.url) === site && !isSiteLoginUrl(hop.url))?.url ?? failed.url;
    tab.notSignedIn = undefined;
    tab.handoff = { browser, appName, url: back, hosts: [site] };
    await openIn(browser, login ?? back);
  }

  private async importSignIn(tab: Tab, options: { quiet?: boolean } = {}): Promise<"done" | "cancelled" | "none" | "failed"> {
    const handoff = tab.handoff;
    if (!handoff || !tab.linked) return "cancelled";
    const window = tab.window();
    const sheet = (options: Electron.MessageBoxOptions) => (window ? dialog.showMessageBox(window as Electron.BaseWindow, options) : dialog.showMessageBox(options));
    if (!handoff.browser) {
      await sheet({
        type: "info",
        message: `Key can’t read ${handoff.appName}’s sign-ins`,
        detail: "Key can bring sign-ins over from Chrome, Edge, Brave, Arc, Vivaldi, Firefox and Safari. Choose one of them under Settings › Browser extension, then try again.",
        buttons: ["OK"],
      });
      return "failed";
    }
    const browser = handoff.browser;
    const source = await locateCookies(browser);
    if (source.problem === "no-access") {
      const { response } = await sheet({
        type: "info",
        message: "Key needs Full Disk Access to read Safari’s sign-ins",
        detail:
          "macOS keeps Safari’s cookies private. To bring this sign-in over, turn Key on under System Settings › Privacy & Security › Full Disk Access, reopen Key and try again. Or choose another browser under Settings › Browser extension.",
        buttons: ["Open Privacy & Security", "Cancel"],
        cancelId: 1,
      });
      if (response === 0) void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
      return "failed";
    }
    const found = await findCookies(source, handoff.hosts).catch(() => undefined);
    const sites = found ? summarize(found) : [];
    if (!found || !sites.length) {
      if (options.quiet) return "none";
      await sheet({
        type: "info",
        message: `No sign-in found in ${browser.name} yet`,
        detail: `Finish signing in to ${siteHost(handoff.url) ?? "the site"} in ${browser.name} first${source.profile ? ` (profile “${source.profile}”)` : ""}, then choose Bring sign-in over again.`,
        buttons: ["OK"],
      });
      return "none";
    }
    const keychain = needsKeychain(found) && browser.keychain;
    const { response } = await sheet({
      type: "question",
      message: `Bring your sign-in over from ${browser.name}?`,
      detail: [
        `Key copies the cookies of these sites from ${browser.name}${source.profile ? ` (profile “${source.profile}”)` : ""} into its own browser, then opens the page again:`,
        "",
        ...sites.map((s) => `• ${s.site} (${s.count} ${s.count === 1 ? "cookie" : "cookies"})`),
        "",
        "Nothing else is read, and nothing in " + browser.name + " changes.",
        ...(keychain ? ["", `macOS will then ask whether Key may use “${keychain.service}”: the key ${browser.name} locks its cookies with. Choose Allow (or Always Allow).`] : []),
      ].join("\n"),
      buttons: ["Bring sign-in over", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return "cancelled";
    let key: Buffer | undefined;
    if (keychain) {
      try {
        key = chromiumKey(await keychainPassword(keychain));
      } catch {
        await sheet({ type: "info", message: "Nothing was brought over", detail: `macOS did not give Key access to “${keychain.service}”, so ${browser.name}’s cookies stay locked.`, buttons: ["OK"] });
        return "failed";
      }
    }
    const cookies = decrypt(found, key);
    const ses = browserSession();
    let set = 0;
    for (const cookie of cookies) await ses.cookies.set(electronCookie(cookie)).then(() => set++, () => undefined);
    await ses.cookies.flushStore().catch(() => undefined);
    tab.handoff = undefined;
    if (!set) {
      await sheet({ type: "info", message: "Nothing was brought over", detail: `${browser.name}’s cookies for these sites could not be read.`, buttons: ["OK"] });
      return "failed";
    }
    void tab.contents.loadURL(handoff.url).catch(() => undefined);
    setTimeout(() => {
      if (tab.notSignedIn) return;
      tab.imported = { browser: browser.name, sites: sites.length, names: sites.map((s) => s.site) };
      tab.changed();
    }, 300);
    this.hosts.noteShared(sites.map((s) => s.site), browser.name);
    // The site asking for a sign-in again right away means the browser was not signed in there.
    const site = siteHost(handoff.url);
    if (site) tab.bringCheck = { site, browser: browser.name, until: Date.now() + 20_000 };
    return "done";
  }
}

/** The same-site page a sign-in form returns to (`?redir=/project/…`, `?next=`, `?return_to=`). */
export function returnTarget(url: string) {
  try {
    const u = new URL(url);
    for (const key of ["redir", "redirect", "next", "return_to", "returnTo"]) {
      const value = u.searchParams.get(key);
      if (!value) continue;
      const target = new URL(value, u.origin);
      if (target.origin === u.origin) return target.href;
    }
  } catch {
    /* not an address */
  }
  return undefined;
}

/** Opens a page in a browser (the default one when Key cannot name it). */
async function openIn(browser: BrowserInfo | undefined, url: string) {
  if (process.env.KEY_BROWSER_SMOKE) return void Object.assign(globalThis, { keySignInOpened: { browser: browser?.id, url } });
  if (!browser || process.platform !== "darwin") return shell.openExternal(url);
  await new Promise<void>((done) => execFile("/usr/bin/open", ["-b", BUNDLE[browser.id], url], (error) => (error ? void shell.openExternal(url).finally(done) : done())));
}
