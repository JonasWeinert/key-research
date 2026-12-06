// Web search lives in the Rust library host (crates/key-desktop-host/src/web_search): the
// providers, filters, merging, caching, retries and the keyed fallback. The main process only
// routes the renderer's `web_*` commands to the host of the right workspace, and tells every
// host the user's keys and Settings over its IPC channel (`web_options`, see services/setup.ts).
// It is the kernel's, as the host's web module is: Find PDF (PDF's buttons, the review's bulk
// full texts through `org.key.web.findPdf`), identifier lookups and adding works (the library)
// all come through here and keep working while org.key.web is off; web's own search and reader
// run as its `web.*` actions (plugins/org.key.web/main).
import type { AppSettings } from "../app-settings";
import type { WebResult } from "../../../../../../../plugins/org.key.web/ui/web-hits";
import type { AccessRouteSeam, BrowserRouteResult } from "../../../../../../../plugins/org.key.access/main/api";

type Invoke = (command: string, args: Record<string, unknown>, workspaceId: string, options?: { binary?: Uint8Array }) => Promise<any>;

/** What a host is told about web search: the polite `mailto`, providers turned on or off,
 *  and each service's key with how it is used. */
export function webOptions(settings: AppSettings, keys: Record<string, { key?: string; mode: string }>) {
  const providers: Record<string, { enabled?: boolean; baseUrl?: string }> = {};
  for (const [id, entry] of Object.entries(settings.webProviders ?? {})) providers[id] = { enabled: entry.enabled, ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}) };
  // The engines' order, fallback and scholarly narrowing (the host's "web" chain).
  const engines = settings.webEngines ?? { order: [], fallback: "next", scholarly: false };
  return { mailto: settings.openalexMailto ?? "", providers, keys, engines };
}

/** A run over many (the library's bulk Find PDF, Find PDF after an add, a review's full texts)
 *  is background work in the host's bridge: it never takes the slow slot a click needs. */
const batch = (args: Record<string, unknown>, through: unknown) => (through === "many" ? { ...args, $background: true } : args);

export class WebSearch {
  constructor(
    private readonly deps: {
      invoke: Invoke;
      emit: (event: string, value?: unknown) => void;
      /** The library to ask when the caller named none (web search needs no particular one). */
      anyWorkspace: () => string | undefined;
      /** Fetching through the institution and the person's browser: org.key.access's seam, none while
       *  it is off (plugins/org.key.access/main). */
      accessRoute?: () => AccessRouteSeam | undefined;
      /** Makes the PDF at `path` a library source's file (the library keeps its own copy). */
      attachPdf?(workspaceId: string, sourceId: string, path: string, title: string): Promise<void>;
      /** No PDF came through the person's browser: the article's page as it showed there
       * (`page.path`, HTML in a folder of its own, removed here) becomes the source's page.
       * Answers whether it did. */
      keepPage?(workspaceId: string, sourceId: string, page: { path: string; url: string }, title: string): Promise<boolean>;
      /** Whether the browser of that name saves PDFs to disk instead of showing them: what Key
       * fetched through it is then in the person's Downloads folder too, and they are told. */
      savesPdfs?(browser: string): Promise<boolean>;
      /** Opens an address in the person's default browser (no browser with Key's extension is
       * connected, so Key cannot capture from there). */
      openExternal?(url: string): void;
    },
  ) {}

  handles(command: string) {
    return command.startsWith("web_") && command !== "web_options" && command !== "web_key_usage";
  }

  async handle(command: string, args: any, workspaceId: string): Promise<unknown> {
    const target = workspaceId || this.deps.anyWorkspace();
    if (!target) throw Error("Choose a workspace");
    // A merge carries every page so far: as JSON in the binary frame, which has room.
    if (command === "web_find_pdf") return this.findPdf(args ?? {}, target);
    if (command === "web_find_pdf_for") return this.findPdfFor(args ?? {}, target);
    const result =
      command === "web_merge" ? await this.deps.invoke(command, {}, target, { binary: new TextEncoder().encode(JSON.stringify(args ?? {})) }) : await this.deps.invoke(command, args ?? {}, target);
    if (command === "web_add_to_library" && result && !result.existed) this.deps.emit("library-changed");
    if (command === "web_add_identifiers" && Array.isArray(result) && result.some((r) => r?.status === "added")) this.deps.emit("library-changed");
    return result;
  }

  /** After the host's open-access chain answered "the PDF is behind the publisher's page"
   * (`status: "browser"`): Key's own browser off screen, then the person's own browser where one
   * with the Key extension is connected (their library sign-in). Find PDF for a library source and for bare
   * metadata (a review's record) both end here. `through`: "one" when the person asked for
   * this article and is there to sign in, else a run over many. */
  private async throughBrowser(result: { status?: string; url?: unknown }, workspaceId: string, through: unknown, title: unknown) {
    const route = this.deps.accessRoute?.();
    // Also with no browser connected: Key's own browser tries first either way, and the answer
    // then says that none is connected (the extension is offered).
    if (result?.status !== "browser" || typeof result.url !== "string" || !route) return undefined;
    return route.fetch(workspaceId, result.url, { interactive: through === "one", title: typeof title === "string" ? title : "" }).catch(() => undefined);
  }
  /** What the browser route left to say about a PDF it did not bring. */
  private notFetched(fetched: Exclude<BrowserRouteResult, { status: "fetched" }>) {
    return { reason: fetched.reason, browser: fetched.browser, message: this.deps.accessRoute?.()?.message(fetched) ?? "" };
  }
  /** `page`: the person asked to open the article's page (Find PDF's "Open page", a review's
   * record page). It goes to the browser route at once, as one article the person is there for:
   * their own browser opens it, and Key captures the PDF, or the page, from there. */
  private static pageOf(page: unknown) {
    return typeof page === "string" && /^https?:\/\//i.test(page) ? page : undefined;
  }
  /** No browser with Key's extension is connected (or the route is off): the page opens in the
   * person's default browser, and the answer says how Key could capture from there. */
  private outside(result: Record<string, unknown>, fetched: BrowserRouteResult | undefined, page: string) {
    const unconnected = !!fetched && fetched.status !== "fetched" && (fetched.reason === "not-connected" || fetched.reason === "off");
    if (fetched && !unconnected) return result;
    this.deps.openExternal?.(page);
    return {
      ...result,
      openedOutside: true,
      browserRoute: {
        reason: unconnected ? (fetched as { reason: string }).reason : "off",
        message: "Opened in your browser. Connect Key’s browser extension (Settings › Browser) and Key captures the PDF from there.",
      },
    };
  }

  /** Find PDF for a library source: attached by the host, or fetched through the browser and
   * attached here. What is left opens in Key's browser as before. */
  private async findPdf(args: { id?: string; title?: string; through?: "one" | "many"; page?: string }, workspaceId: string) {
    const { title, page: asked, ...others } = args;
    const page = WebSearch.pageOf(asked);
    const { through: given, ...rest } = others;
    const through = page ? "one" : given;
    // Where the search is, for the source's page (its Find PDF card draws the stages).
    const stage = (at: "openAccess" | "publisher" | "download" | "reading") => typeof rest.id === "string" && this.deps.emit("find-pdf-stage", { workspaceId, sourceId: rest.id, stage: at });
    if (!page) stage("openAccess");
    let result = page ? { status: "browser", url: page } : await this.deps.invoke("web_find_pdf", batch(rest, through), workspaceId);
    const viaBrowser = typeof rest.id === "string" && !!this.deps.attachPdf && result?.status === "browser" && typeof result.url === "string" && !!this.deps.accessRoute?.();
    if (viaBrowser) stage("publisher");
    const fetched = typeof rest.id === "string" && this.deps.attachPdf ? await this.throughBrowser(result, workspaceId, through, title) : undefined;
    if (fetched?.status === "fetched") {
      stage("download");
      await this.deps.attachPdf!(workspaceId, rest.id!, fetched.path, typeof title === "string" ? title : "");
      const alsoSaved = await this.deps.savesPdfs?.(fetched.browser).catch(() => false);
      result = { ...result, status: "attached", via: "browser", browser: fetched.browser, ...(alsoSaved ? { alsoInDownloads: true } : {}) };
    } else if (fetched) {
      // The page the browser showed is saved with the source; said only when it was.
      const shown = "page" in fetched ? fetched.page : undefined;
      const saved = shown && typeof rest.id === "string" && this.deps.keepPage ? await this.deps.keepPage(workspaceId, rest.id, shown, typeof title === "string" ? title : "").catch(() => false) : false;
      result = { ...result, ...(saved ? { savedPage: true } : {}), browserRoute: this.notFetched(saved ? fetched : { ...fetched, page: undefined }) };
      if (saved) this.deps.emit("library-changed");
    }
    if (result?.status === "attached") {
      stage("reading");
      this.deps.emit("library-changed");
    }
    return page ? this.outside(result, fetched, page) : result;
  }

  /** Find PDF for bare metadata (a review's record): downloaded by the host, or fetched through
   * the browser, either way a file in a temporary folder of its own that the caller takes. */
  private async findPdfFor(args: { through?: "one" | "many"; page?: unknown } & Record<string, unknown>, workspaceId: string) {
    const { through: given, page: asked, ...rest } = args;
    const page = WebSearch.pageOf(asked);
    const through = page ? "one" : given;
    const result = page ? { status: "browser", url: page } : await this.deps.invoke("web_find_pdf_for", batch(rest, through), workspaceId);
    const fetched = await this.throughBrowser(result, workspaceId, through, rest.title);
    if (fetched?.status === "fetched") return { ...result, status: "downloaded", path: fetched.path, mime: "application/pdf", via: "browser", browser: fetched.browser, url: fetched.from || result.url };
    // A review's record keeps no page: what the browser showed is left in it.
    const answer = fetched ? { ...result, browserRoute: this.notFetched({ ...fetched, page: undefined }) } : result;
    return page ? this.outside(answer, fetched, page) : answer;
  }

  /** Adds a work (looked up by its DOI first, when it has one) as the search page does. */
  add(workspaceId: string, work: WebResult, lookup = false) {
    return this.handle("web_add_to_library", { work, lookup }, workspaceId) as Promise<{ source: { id: string }; existed: boolean; work: WebResult }>;
  }
}
