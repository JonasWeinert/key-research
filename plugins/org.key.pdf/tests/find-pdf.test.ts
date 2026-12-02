import { describe, expect, it } from "vitest";
import { EXTENSION_HINT, findPdfMessage, findingPdfLabel, needsExtension, type FindPdfResult } from "../ui/find-pdf";

describe("Find PDF's wording", () => {
  it("says the open-access chain alone runs when no browser is connected", () => {
    expect(findingPdfLabel()).toBe("Looking for a free, legal (open-access) PDF…");
  });
  it("names the browser and the library's access when one is connected", () => {
    expect(findingPdfLabel("Chrome")).toBe("Looking for the PDF: open access first, then through Chrome with your library’s access…");
  });
  it("offers the extension only when the search ended on a page and no browser was connected", () => {
    const page: FindPdfResult = { status: "browser", url: "https://publisher.test/article", browserRoute: { reason: "not-connected", message: "" } };
    expect(needsExtension(page)).toBe(true);
    // No tab is opened by itself: the page is said to be there to open.
    expect(findPdfMessage(page)).toMatch(/A PDF you open on the publisher’s page is attached/);
    expect(findPdfMessage(page, true)).toMatch(/publisher’s page is open/);
    expect(EXTENSION_HINT).toMatch(/browser extension/);
    // Turned off on purpose, tried and failed, found, or nowhere to look: no offer.
    expect(needsExtension({ ...page, browserRoute: { reason: "off", message: "" } })).toBe(false);
    expect(needsExtension({ ...page, browserRoute: { reason: "no-pdf", browser: "Chrome", message: "The publisher's page shows no PDF to Chrome." } })).toBe(false);
    expect(needsExtension({ status: "attached", via: "unpaywall" })).toBe(false);
    expect(needsExtension({ status: "notFound" })).toBe(false);
    expect(needsExtension(undefined)).toBe(false);
  });
  it("says when the browser also saved the PDF to Downloads", () => {
    expect(findPdfMessage({ status: "attached", via: "browser", browser: "Google Chrome" })).toBe("Found the PDF through Google Chrome");
    expect(findPdfMessage({ status: "attached", via: "browser", browser: "Google Chrome", alsoInDownloads: true })).toMatch(/set to download PDFs, so a copy is in your Downloads folder too/);
  });
});
