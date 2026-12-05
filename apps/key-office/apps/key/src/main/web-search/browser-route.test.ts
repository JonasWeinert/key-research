import { describe, expect, it, vi } from "vitest";
import { WebSearch } from "./index";
import type { AccessRouteSeam, BrowserRouteResult } from "../../../../../../../plugins/org.key.access/main/api";
import { browserRouteMessage } from "../../../../../../../plugins/org.key.access/main/access-route";

/** A web search service over a host that answers `host`, with a browser route that answers `fetched`. */
function setup(host: Record<string, unknown>, fetched: BrowserRouteResult | undefined, available = true) {
  const invoke = vi.fn(async (_command: string, _args: Record<string, unknown>) => host);
  const fetch = vi.fn(async (_workspace: string, _landing: string, _options: { interactive?: boolean; title?: string }) => fetched!);
  const attachPdf = vi.fn(async () => undefined);
  const emit = vi.fn();
  const search = new WebSearch({ invoke, emit, anyWorkspace: () => "w", accessRoute: () => ({ available: () => available, fetch, message: browserRouteMessage }) as unknown as AccessRouteSeam, attachPdf });
  return { search, invoke, fetch, attachPdf, emit };
}
const got: BrowserRouteResult = { status: "fetched", path: "/tmp/job/Article.pdf", from: "https://cdn.example/a.pdf", browser: "Google Chrome", route: "Library proxy · LSE", publisher: "elsevier" };
const behindPage = { status: "browser", url: "https://doi.org/10.1016/x", tried: [] };

describe("Find PDF through the browser", () => {
  it("attaches the fetched PDF to a library source, and says which browser", async () => {
    const { search, invoke, fetch, attachPdf, emit } = setup(behindPage, got);
    expect(await search.handle("web_find_pdf", { id: "s1", title: "A paper", through: "one" }, "w")).toMatchObject({ status: "attached", via: "browser", browser: "Google Chrome" });
    // The host is asked as before: the route's own arguments stay here.
    expect(invoke).toHaveBeenCalledWith("web_find_pdf", { id: "s1" }, "w");
    expect(fetch).toHaveBeenCalledWith("w", "https://doi.org/10.1016/x", { interactive: true, title: "A paper" });
    expect(attachPdf).toHaveBeenCalledWith("w", "s1", "/tmp/job/Article.pdf", "A paper");
    expect(emit).toHaveBeenCalledWith("library-changed");
  });

  it("hands a review's record the same file, as the host's own download would be", async () => {
    const { search, invoke, fetch, attachPdf } = setup(behindPage, got);
    expect(await search.handle("web_find_pdf_for", { doi: "10.1016/x", title: "A paper", through: "many" }, "w")).toMatchObject({ status: "downloaded", path: "/tmp/job/Article.pdf", mime: "application/pdf", via: "browser", url: "https://cdn.example/a.pdf" });
    // A run over many is background work in the host's bridge: a click's Find PDF goes first.
    expect(invoke).toHaveBeenCalledWith("web_find_pdf_for", { doi: "10.1016/x", title: "A paper", $background: true }, "w");
    expect(fetch).toHaveBeenCalledWith("w", "https://doi.org/10.1016/x", { interactive: false, title: "A paper" });
    expect(attachPdf).not.toHaveBeenCalled();
    await search.handle("web_find_pdf", { id: "s2", title: "Another", through: "many" }, "w");
    expect(invoke).toHaveBeenCalledWith("web_find_pdf", { id: "s2", $background: true }, "w");
  });

  it("leaves the host's answer alone when it found the PDF itself, or found nothing to open", async () => {
    for (const command of ["web_find_pdf", "web_find_pdf_for"])
      for (const answer of [{ status: "attached", via: "openalex" }, { status: "downloaded", path: "/tmp/x.pdf" }, { status: "notFound" }, { status: "hasFile" }]) {
        const { search, fetch } = setup(answer, got);
        expect(await search.handle(command, { id: "s1" }, "w")).toEqual(answer);
        expect(fetch).not.toHaveBeenCalled();
      }
  });

  it("with institutional access turned off, leaves the publisher's page to open in Key's browser", async () => {
    for (const command of ["web_find_pdf", "web_find_pdf_for"]) {
      const invoke = vi.fn(async () => behindPage);
      const attachPdf = vi.fn(async () => undefined);
      const search = new WebSearch({ invoke, emit: vi.fn(), anyWorkspace: () => "w", accessRoute: () => undefined, attachPdf });
      // The host's answer as it is: no browser fetch, no browser message, nothing attached.
      expect(await search.handle(command, { id: "s1", title: "A paper", through: "one" }, "w")).toEqual(behindPage);
      expect(attachPdf).not.toHaveBeenCalled();
    }
  });

  it("asks the route also when no browser is connected, and passes on that none is", async () => {
    // Key's own browser tries first either way; "not-connected" is what offers the extension.
    const none: BrowserRouteResult = { status: "skipped", reason: "not-connected", detail: "No browser is connected" };
    for (const command of ["web_find_pdf", "web_find_pdf_for"]) {
      const { search, fetch } = setup(behindPage, none, false);
      expect(await search.handle(command, { id: "s1" }, "w")).toMatchObject({ status: "browser", url: "https://doi.org/10.1016/x", browserRoute: { reason: "not-connected" } });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    // What Key's own browser brought is attached like any other.
    const own: BrowserRouteResult = { status: "fetched", path: "/tmp/direct/Article.pdf", from: "https://publisher.example/a", browser: "Key’s own browser", route: "The page as it is" };
    const { search, attachPdf } = setup(behindPage, own, false);
    expect(await search.handle("web_find_pdf", { id: "s1", title: "A paper" }, "w")).toMatchObject({ status: "attached", via: "browser", browser: "Key’s own browser" });
    expect(attachPdf).toHaveBeenCalledWith("w", "s1", "/tmp/direct/Article.pdf", "A paper");
  });

  it("keeps the publisher's page as the way on, with why the browser brought nothing", async () => {
    const failed: BrowserRouteResult = { status: "failed", reason: "needs-you", detail: "", browser: "Firefox", host: "login.lse.example" };
    for (const command of ["web_find_pdf", "web_find_pdf_for"]) {
      const { search, attachPdf } = setup(behindPage, failed);
      expect(await search.handle(command, { id: "s1" }, "w")).toMatchObject({ status: "browser", url: "https://doi.org/10.1016/x", browserRoute: { reason: "needs-you", browser: "Firefox", message: "Firefox was asked to sign in at login.lse.example and nobody did. Sign in there, then find the PDF again." } });
      expect(attachPdf).not.toHaveBeenCalled();
    }
  });

  it("saves the page the browser showed with the source when no PDF came, and says so", async () => {
    const page = { path: "/tmp/job/Page.html", url: "https://publisher.example/article/1" };
    const failed: BrowserRouteResult = { status: "failed", reason: "no-pdf", detail: "", browser: "Google Chrome", page };
    const invoke = vi.fn(async () => behindPage);
    const emit = vi.fn();
    const keepPage = vi.fn(async () => true);
    const fetch = vi.fn(async () => failed);
    const search = new WebSearch({ invoke, emit, anyWorkspace: () => "w", accessRoute: () => ({ available: () => true, fetch, message: browserRouteMessage }) as unknown as AccessRouteSeam, attachPdf: vi.fn(), keepPage });
    const result = (await search.handle("web_find_pdf", { id: "s1", title: "A paper", through: "many" }, "w")) as { savedPage?: boolean; browserRoute: { message: string } };
    expect(keepPage).toHaveBeenCalledWith("w", "s1", page, "A paper");
    expect(result.savedPage).toBe(true);
    expect(result.browserRoute.message).toMatch(/Key saved the page/);
    expect(emit).toHaveBeenCalledWith("library-changed");
    // The page could not be kept: nothing is claimed.
    keepPage.mockResolvedValueOnce(false);
    const plain = (await search.handle("web_find_pdf", { id: "s1", title: "A paper" }, "w")) as { savedPage?: boolean; browserRoute: { message: string } };
    expect(plain.savedPage).toBeUndefined();
    expect(plain.browserRoute.message).not.toMatch(/saved the page/);
    // A review's record keeps no page.
    const record = (await search.handle("web_find_pdf_for", { doi: "10.1/x", title: "A paper" }, "w")) as { browserRoute: { message: string } };
    expect(record.browserRoute.message).not.toMatch(/saved the page/);
    expect(keepPage).toHaveBeenCalledTimes(2);
  });

  it("opens a page the person asked for in their own browser at once, and captures from there", async () => {
    for (const command of ["web_find_pdf", "web_find_pdf_for"]) {
      const { search, invoke, fetch, attachPdf } = setup({ status: "notFound" }, got);
      const result = await search.handle(command, { id: "s1", doi: "10.1016/x", title: "A paper", through: "many", page: "https://publisher.example/a" }, "w");
      // No open-access lookup first, and as one article the person is there for.
      expect(invoke).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledWith("w", "https://publisher.example/a", { interactive: true, title: "A paper" });
      expect(result).toMatchObject(command === "web_find_pdf" ? { status: "attached", via: "browser" } : { status: "downloaded", path: "/tmp/job/Article.pdf" });
      expect(attachPdf).toHaveBeenCalledTimes(command === "web_find_pdf" ? 1 : 0);
    }
  });

  it("opens the page in the default browser when none with Key's extension is connected, and says how Key could capture", async () => {
    const none: BrowserRouteResult = { status: "skipped", reason: "not-connected", detail: "No browser is connected" };
    for (const command of ["web_find_pdf", "web_find_pdf_for"])
      for (const route of [true, false]) {
        const openExternal = vi.fn();
        const fetch = vi.fn(async () => none);
        const search = new WebSearch({ invoke: vi.fn(), emit: vi.fn(), anyWorkspace: () => "w", accessRoute: () => (route ? ({ available: () => false, fetch, message: browserRouteMessage } as unknown as AccessRouteSeam) : undefined), attachPdf: vi.fn(), openExternal });
        const result = await search.handle(command, { id: "s1", title: "A paper", page: "https://publisher.example/a" }, "w");
        expect(openExternal).toHaveBeenCalledWith("https://publisher.example/a");
        expect(result).toMatchObject({ status: "browser", openedOutside: true, browserRoute: { message: expect.stringMatching(/browser extension/) } });
      }
    // A browser that brought nothing is no reason to open another.
    const failed: BrowserRouteResult = { status: "failed", reason: "timeout", detail: "", browser: "Firefox" };
    const openExternal = vi.fn();
    const search = new WebSearch({ invoke: vi.fn(), emit: vi.fn(), anyWorkspace: () => "w", accessRoute: () => ({ available: () => true, fetch: async () => failed, message: browserRouteMessage }) as unknown as AccessRouteSeam, attachPdf: vi.fn(), openExternal });
    expect(await search.handle("web_find_pdf_for", { title: "A paper", page: "https://publisher.example/a" }, "w")).toMatchObject({ browserRoute: { reason: "timeout" } });
    expect(openExternal).not.toHaveBeenCalled();
  });
});
