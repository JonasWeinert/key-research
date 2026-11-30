// @vitest-environment jsdom
import { actionHost, ITEM13_ROUTES, TEST_WINDOW_ID, strictActions } from "./test-action-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AddSheetBody, routePaths } from "./AddSheet";
import { BibLinksSettings, EndNoteSettings, bibLinkLine, endnoteLine } from "./ReferenceManagerSettings";
import { endnoteReportLine, isMissingCommand, unavailable } from "./reference-managers-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The design system is compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;

type Args = Record<string, unknown>;
type Handler = (args: Args) => unknown;

/** The host's reading of pasted text, near enough for these tests (key-store's read_identifiers). */
function readIdentifiers(text: string) {
  const one = (piece: string) => {
    const p = piece.trim();
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i))) return { kind: "doi", value: m[1].toLowerCase() };
    if ((m = p.match(/^PMID:?\s*(\d{4,9})$/i))) return { kind: "pmid", value: m[1] };
    if ((m = p.match(/^(PMC\d{4,9})$/i))) return { kind: "pmcid", value: m[1].toUpperCase() };
    if ((m = p.match(/^arxiv:\s*(\d{4}\.\d{4,5})$/i))) return { kind: "arxiv", value: m[1] };
    if ((m = p.match(/^(?:ISBN:?\s*)?(97[89][\d-]{10,14})$/i))) return { kind: "isbn", value: m[1].replace(/-/g, "") };
    return null;
  };
  const out: { text: string; identifier: { kind: string; value: string } | null }[] = [];
  for (const piece of text.split(/[\n\r,;\t]+/).map((p) => p.trim()).filter(Boolean)) {
    const whole = one(piece);
    if (whole) {
      out.push({ text: whole.value, identifier: whole });
      continue;
    }
    const words = piece.split(/\s+/);
    if (words.length > 1 && words.every((w) => one(w))) for (const w of words) out.push({ text: one(w)!.value, identifier: one(w) });
    else out.push({ text: piece, identifier: null });
  }
  return out;
}

const OUTCOMES: Record<string, Args> = {
  "10.1000/found": { status: "added", sourceId: "s1", title: "A found paper", pdf: true },
  "10.1000/mine": { status: "exists", sourceId: "s0", title: "Mine already" },
  "PMID 33599681": { status: "notFound", message: "No record of it was found" },
};

let root: Root | undefined;
let host: HTMLElement | undefined;
let calls: [string, Args][] = [];
const bridge = {
  // Dialogs and Key Sync are ui.* actions naming this window (they reach these mocks, test-action-host).
  actionWindowId: vi.fn(() => TEST_WINDOW_ID),
  importPaths: vi.fn(async (_ws: string, paths: string[]) => paths.map((p, i) => ({ id: `new${i}`, title: p }))),
  pathForFile: vi.fn((file: File) => (file as unknown as { path: string }).path),
  choosePath: vi.fn(async (): Promise<string | null> => null),
  appSettings: vi.fn(async () => ({ settings: {}, info: { zoteroFound: true, zoteroDir: "/Users/someone/Zotero" } })),
};

function invokeWith(extra: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    web_read_identifiers: ({ text }) => readIdentifiers(String(text)),
    web_add_identifiers: ({ text }) => [{ text, ...(OUTCOMES[String(text)] ?? { status: "notFound" }) }],
    scholarly_lookup_resource: () => ({ doi: null }),
    store_source: ({ id }) => ({ id, title: "A found paper" }),
    store_collections: () => [{ id: "c1", parentId: null, name: "Thesis", position: 0, sourceCount: 3 }],
    store_zotero_plugin_status: () => ({ configured: false, paused: false }),
    store_zotero_status: () => ({}),
    // Dropped files become sources through library.import.files (the old preload importPaths).
    store_import_files: ({ paths }) => (paths as string[]).map((p, i) => ({ id: `new${i}`, title: p })),
    ...extra,
  };
  const answer = async (command: string, args: Args = {}) => {
    calls.push([command, args]);
    const handler = handlers[command];
    if (!handler) throw Error(`Unknown command ${command}`);
    return handler(args);
  };
  // Item 13: typed actions reach the same handlers.
  (window as unknown as { key: Record<string, unknown> }).key = { ...bridge, action: actionHost(answer as never, ITEM13_ROUTES).action };
  return answer;
}

const settle = (ms = 0) => act(() => new Promise((r) => setTimeout(r, ms)));
async function render(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  await settle();
  return host;
}
const props = { workspaceId: "w1", onClose: vi.fn(), onAdded: vi.fn(), onChanged: vi.fn(), onBlank: vi.fn() };
const sheet = (invoke: ReturnType<typeof invokeWith>, more: Partial<React.ComponentProps<typeof AddSheetBody>> = {}) => render(<AddSheetBody invoke={invoke as never} {...props} {...more} />);

const field = () => host!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Identifiers"]')!;
const tokens = () => [...host!.querySelectorAll<HTMLElement>(".kx-add-token")].map((t) => `${t.querySelector(".kx-token-scope")!.textContent} ${t.querySelector(".kx-token-value")!.textContent}`);
const button = (name: string | RegExp, within: ParentNode = host!) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (typeof name === "string" ? b.textContent!.trim() === name : name.test(b.textContent!.trim())));
const click = async (element: Element | null | undefined) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
};
async function paste(text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  await act(async () => void field().dispatchEvent(event));
  await settle();
}
async function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function press(key: string) {
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  await settle(20);
}
async function drop(paths: string[], target: Element = host!.querySelector(".kx-add-sheet")!, links = "") {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: paths.length ? ["Files"] : ["text/uri-list"], files: paths.map((path) => ({ path, name: path.split("/").pop() })), getData: (type: string) => (type === "text/uri-list" ? links : "") },
  });
  await act(async () => void target.dispatchEvent(event));
  await settle(20);
}

beforeEach(() => {
  calls = [];
  (window as unknown as { key: typeof bridge }).key = bridge;
  for (const f of [...Object.values(bridge), props.onClose, props.onAdded, props.onChanged, props.onBlank]) f.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("the Add sheet's identifier field", () => {
  it("opens with the field focused and turns a pasted mixed list into tokens by kind", async () => {
    await sheet(invokeWith());
    expect(document.activeElement).toBe(field());
    await paste("10.1000/found, PMID 33599681\nPMC8190434 arXiv:1706.03762; 978-0-262-03384-8\nhttps://example.org/article");
    expect(tokens()).toEqual(["DOI 10.1000/found", "PMID 33599681", "PMCID PMC8190434", "arXiv 1706.03762", "ISBN 9780262033848", "Link example.org/article"]);
    expect(field().value).toBe("");
    expect(host!.querySelector("#kx-add-ids-status")!.textContent).toBe("1 DOI, 1 PMID, 1 PMCID, 1 arXiv, 1 ISBN, 1 Link");
    // The same identifier pasted again is not a second token.
    await paste("10.1000/FOUND");
    expect(tokens()).toHaveLength(6);
  });

  it("keeps unrecognised text in the field, editable and flagged", async () => {
    await sheet(invokeWith());
    await paste("10.1000/found\nhello world");
    expect(tokens()).toEqual(["DOI 10.1000/found"]);
    expect(field().value).toBe("hello world");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(host!.querySelector(".kx-add-ids-field")!.hasAttribute("data-flagged")).toBe(true);
    expect(host!.querySelector("#kx-add-ids-status")!.textContent).toMatch(/^Not recognised/);
    // Editing it clears the flag until it is read again.
    await type("hello");
    expect(field().hasAttribute("aria-invalid")).toBe(false);
  });

  it("tokenises typed entries at a separator, and at a space only once they read as identifiers", async () => {
    await sheet(invokeWith());
    await type("PMID ");
    expect(tokens()).toEqual([]);
    expect(field().value).toBe("PMID ");
    await type("PMID 33599681 ");
    expect(tokens()).toEqual(["PMID 33599681"]);
    await type("10.1000/found,");
    expect(tokens()).toEqual(["PMID 33599681", "DOI 10.1000/found"]);
    // Backspace in the empty field takes the last token away, as in the search field.
    await press("Backspace");
    expect(tokens()).toEqual(["PMID 33599681"]);
  });

  it("looks each token up on Return and says what became of it", async () => {
    const invoke = invokeWith();
    await sheet(invoke, { collectionId: "c1" });
    await paste("10.1000/found 10.1000/mine");
    await type("PMID 33599681");
    await press("Enter");
    await settle(30);
    const lookups = calls.filter(([c]) => c === "web_add_identifiers").map(([, a]) => a);
    expect(lookups.map((a) => a.text).sort()).toEqual(["10.1000/found", "10.1000/mine", "PMID 33599681"]);
    expect(lookups.every((a) => a.collectionId === "c1" && a.findPdf === true)).toBe(true);
    const rows = [...host!.querySelectorAll(".kx-add-ids-results li")].map((li) => `${li.getAttribute("data-status")}: ${li.querySelector("small")!.textContent}`);
    expect(rows).toEqual(["added: DOI 10.1000/found · Added · with PDF", "exists: DOI 10.1000/mine · Already in library", "notFound: PMID 33599681 · No record of it was found"]);
    expect(host!.querySelector(".kx-identifier-tally")!.textContent).toBe("1 added · 1 already in library · 1 not added");
    expect(props.onAdded).toHaveBeenCalledWith({ id: "s1", title: "A found paper" });
    // Several were asked for: the sheet stays to show them.
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("closes after a single identifier was added, and offers a link without a DOI as a web page", async () => {
    await sheet(invokeWith());
    await type("10.1000/found");
    await press("Enter");
    await settle(30);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    act(() => root?.unmount());
    host?.remove();

    await sheet(invokeWith({ source_ingest: () => ({ state: "library", source: { id: "w9", title: "A page" }, sourceId: "w9", created: true, existed: false, matched: null, changed: [], conflicts: [] }) }));
    await paste("https://example.org/article");
    await press("Enter");
    await settle(30);
    expect(calls.some(([c, a]) => c === "scholarly_lookup_resource" && a.resource === "https://example.org/article")).toBe(true);
    const row = host!.querySelector(".kx-add-ids-results li")!;
    expect(row.getAttribute("data-status")).toBe("notFound");
    await click(button("Save as web page", row));
    expect(host!.querySelector(".kx-add-ids-results li")!.getAttribute("data-status")).toBe("added");
  });
});

describe("the Add sheet's two columns", () => {
  it("shows the tiles and the drop zone, and switches the right side to a manager and back", async () => {
    await sheet(invokeWith());
    const tiles = [...host!.querySelectorAll(".kx-add-tile strong")].map((t) => t.textContent);
    expect(tiles).toEqual(["Zotero", "EndNote", "JabRef / BibDesk", "Mendeley", "Other reference managers"]);
    expect(host!.querySelector(".kx-add-drop h3")!.textContent).toBe("Drop files here");
    expect(button("Choose files…")).toBeTruthy();

    await click(host!.querySelector('.kx-add-tile[data-manager="mendeley"]'));
    expect(host!.querySelector(".kx-add-drop")).toBeNull();
    const panel = host!.querySelector(".kx-add-panel")!;
    expect(panel.getAttribute("aria-labelledby")).toBe("kx-add-panel-title");
    expect(panel.querySelector("h3")!.textContent).toBe("Bring your library from Mendeley");
    expect(document.activeElement).toBe(panel.querySelector("h3"));
    expect(panel.querySelectorAll(".kx-add-steps > li")).toHaveLength(4);
    expect(host!.querySelector('.kx-add-tile[data-manager="mendeley"]')!.getAttribute("aria-pressed")).toBe("true");

    await click(host!.querySelector('.kx-add-tile[data-manager="other"]'));
    expect([...host!.querySelectorAll(".kx-add-others dt")].map((d) => d.textContent)).toEqual(["Citavi", "Paperpile", "Papers (ReadCube)", "RefWorks", "EndNote Online", "Anything else"]);

    await click(button(/Files$/, host!.querySelector(".kx-add-panel")!));
    expect(host!.querySelector(".kx-add-panel")).toBeNull();
    expect(host!.querySelector(".kx-add-drop")).toBeTruthy();
  });

  it("opens the Zotero sheet in import and in sync mode, and shows a sync that is set up", async () => {
    const opened: unknown[] = [];
    const listen = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener("key:open-zotero", listen);
    await sheet(invokeWith());
    await click(host!.querySelector('.kx-add-tile[data-manager="zotero"]'));
    await click(button("Import…"));
    await click(button("Set up…"));
    expect(opened).toEqual([{ mode: "import" }, { mode: "sync" }]);
    expect(props.onClose).toHaveBeenCalledTimes(2);
    act(() => root?.unmount());
    host?.remove();

    await sheet(invokeWith({ store_zotero_plugin_status: () => ({ configured: true, paused: false, connection: "not-running", syncedAt: Date.now() - 5 * 60_000 }) }));
    await click(host!.querySelector('.kx-add-tile[data-manager="zotero"]'));
    expect(host!.querySelector(".kx-add-status")!.textContent).toMatch(/In sync with Zotero\. Zotero is not running\..*Last synced 5 minutes ago/);
    await click(button("Manage…"));
    expect(opened).toHaveLength(3);
    expect(opened[2] ?? undefined).toBeUndefined();
    window.removeEventListener("key:open-zotero", listen);
  });

  it("sends a chosen exported file to the import preview", async () => {
    const requests: unknown[] = [];
    const listen = (e: Event) => requests.push((e as CustomEvent).detail);
    window.addEventListener("key:open-bib-import", listen);
    bridge.choosePath.mockResolvedValueOnce("/Users/someone/Downloads/export.txt");
    await sheet(invokeWith(), { collectionId: "c1" });
    await click(host!.querySelector('.kx-add-tile[data-manager="mendeley"]'));
    await click(button("Choose exported file…"));
    expect(requests).toEqual([{ workspaceId: "w1", collectionId: "c1", paths: ["/Users/someone/Downloads/export.txt"] }]);
    window.removeEventListener("key:open-bib-import", listen);
  });
});

describe("files dropped on the Add sheet", () => {
  it("routes each kind of path", () => {
    expect(routePaths(["/a/paper.pdf", "/a/refs.bib", "/a/export.RIS", "/a/My Library.enl", "/a/Other.enlp/", "/a/folder", "/a/endnote.xml", "/a/notes.docx", "/a/items.json", "/a/pubmed.nbib"])).toEqual({
      endnote: "/a/My Library.enl",
      bibliography: ["/a/refs.bib", "/a/export.RIS", "/a/endnote.xml", "/a/items.json", "/a/pubmed.nbib"],
      documents: ["/a/paper.pdf", "/a/folder", "/a/notes.docx"],
    });
  });

  it("adds a PDF as a source and opens the import preview for a .bib file", async () => {
    const requests: unknown[] = [];
    const listen = (e: Event) => requests.push((e as CustomEvent).detail);
    window.addEventListener("key:open-bib-import", listen);
    await sheet(invokeWith(), { collectionId: "c1" });
    await drop(["/a/paper.pdf"]);
    if (strictActions) expect(calls).toContainEqual(["store_import_files", { paths: ["/a/paper.pdf"], collectionId: "c1" }]);
    else expect(bridge.importPaths).toHaveBeenCalledWith("w1", ["/a/paper.pdf"], "c1");
    expect(props.onChanged).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(requests).toEqual([]);

    // Anywhere on the sheet, also over a manager's panel.
    await click(host!.querySelector('.kx-add-tile[data-manager="other"]'));
    await drop(["/a/refs.bib"], host!.querySelector(".kx-add-panel")!);
    expect(requests).toEqual([{ workspaceId: "w1", collectionId: "c1", paths: ["/a/refs.bib"] }]);
    // The .bib file is previewed, never imported as a source.
    if (strictActions) expect(calls.filter(([command]) => command === "store_import_files")).toHaveLength(1);
    else expect(bridge.importPaths).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(2);
    window.removeEventListener("key:open-bib-import", listen);
  });

  it("opens the EndNote panel for a dropped library, and reads a dropped link as an identifier", async () => {
    await sheet(
      invokeWith({
        store_endnote_libraries: () => ({ libraries: [] }),
        store_endnote_status: () => ({ configured: false }),
        store_endnote_preview: ({ path }) => ({ path, name: "Dropped", references: 12, files: 3, groups: [] }),
      }),
    );
    await drop(["/Users/someone/Documents/Dropped.enlp"]);
    expect(host!.querySelector(".kx-add-panel")!.getAttribute("data-manager")).toBe("endnote");
    expect(calls.some(([c, a]) => c === "store_endnote_preview" && a.path === "/Users/someone/Documents/Dropped.enlp")).toBe(true);
    expect(host!.querySelector(".kx-add-under [role=status]")!.textContent).toBe("12 references · 3 files");
    expect(bridge.importPaths).not.toHaveBeenCalled();

    await drop([], host!.querySelector(".kx-add-sheet")!, "https://doi.org/10.1000/found");
    expect(tokens()).toEqual(["DOI 10.1000/found"]);
  });
});

describe("the EndNote panel", () => {
  const LIBRARIES = {
    libraries: [
      { path: "/Users/someone/Documents/My EndNote Library.enl", name: "My EndNote Library", modifiedAt: Date.now() - 3_600_000 },
      { path: "/Users/someone/Documents/Thesis.enlp", name: "Thesis", modifiedAt: null },
    ],
  };
  const REPORT = { added: 40, updated: 2, unchanged: 0, trashed: 0, collections: 3, notes: 1, linkedFiles: 12, missingFiles: 1, conflictCount: 0, conflicts: [] };
  const endnoteHost = (more: Record<string, Handler> = {}) =>
    invokeWith({
      store_endnote_libraries: () => LIBRARIES,
      store_endnote_status: () => ({ configured: false }),
      store_endnote_preview: ({ path }) => ({ path, name: "x", references: String(path).includes("Thesis") ? 1 : 1234, files: 320, groups: [{ id: "g1", name: "Chapter 1", references: 10 }] }),
      store_endnote_progress: () => null,
      store_endnote_import: () => REPORT,
      store_endnote_configure: ({ path }) => ({ configured: true, path, name: "My EndNote Library" }),
      store_endnote_sync: () => ({ ran: true, report: REPORT }),
      ...more,
    });

  it("lists the libraries found, previews the chosen one and says it only reads", async () => {
    await sheet(endnoteHost());
    await click(host!.querySelector('.kx-add-tile[data-manager="endnote"]'));
    await settle(10);
    const panel = host!.querySelector(".kx-add-panel")!;
    expect(panel.querySelector("h3")!.textContent).toBe("Import or keep following an EndNote library");
    expect([...panel.querySelectorAll(".kx-add-library > span")].map((s) => s.firstChild!.textContent)).toEqual(["My EndNote Library", "Thesis"]);
    expect(panel.querySelector<HTMLInputElement>(".kx-add-library input")!.checked).toBe(true);
    expect(panel.querySelector(".kx-add-under [role=status]")!.textContent).toBe("1,234 references · 320 files · 1 group");
    expect(panel.textContent).toContain("Key never changes your EndNote library");
    await click(panel.querySelectorAll<HTMLInputElement>(".kx-add-library input")[1]);
    expect(panel.querySelector(".kx-add-under [role=status]")!.textContent).toBe("1 reference · 320 files · 1 group");
  });

  it("imports once, or configures following and reads the library", async () => {
    await sheet(endnoteHost());
    await click(host!.querySelector('.kx-add-tile[data-manager="endnote"]'));
    await settle(10);
    await click(button("Import once"));
    await settle(10);
    const imported = calls.find(([c]) => c === "store_endnote_import")![1];
    expect(imported).toEqual({ path: LIBRARIES.libraries[0].path, options: { attachments: true, notes: true, mirrorGroups: true } });
    expect(host!.querySelector('.kx-add-status[data-state="ok"]')!.textContent).toBe("Imported. 40 added · 2 updated · 12 files attached · 1 file not found");

    await click(host!.querySelector('input[aria-label="Notes"]'));
    await click(button("Keep following"));
    await settle(10);
    expect(calls.find(([c]) => c === "store_endnote_configure")![1]).toEqual({ path: LIBRARIES.libraries[0].path, options: { attachments: true, notes: false, mirrorGroups: true }, enabled: true });
    expect(calls.some(([c, a]) => c === "store_endnote_sync" && a.force === true)).toBe(true);
    expect(host!.querySelector('.kx-add-status[data-state="ok"]')!.textContent).toMatch(/^Following this library\./);
  });

  it("offers the file route when the host has no EndNote commands", async () => {
    // No store_endnote_* handler: the mock answers "Unknown command …".
    await sheet(invokeWith());
    await click(host!.querySelector('.kx-add-tile[data-manager="endnote"]'));
    await settle(10);
    const panel = host!.querySelector(".kx-add-panel")!;
    expect(panel.textContent).toContain("not available in this version of Key yet");
    expect(panel.querySelector(".kx-inline-error")).toBeNull();
    expect(panel.querySelectorAll(".kx-add-steps > li")).toHaveLength(3);
    expect(button("Choose exported file…", panel)).toBeTruthy();
    expect(button("Keep following", panel)).toBeUndefined();
  });

  it("shows an error from the host without breaking the panel", async () => {
    await sheet(endnoteHost({ store_endnote_preview: () => Promise.reject(Error("The library is open in EndNote and locked")) }));
    await click(host!.querySelector('.kx-add-tile[data-manager="endnote"]'));
    await settle(10);
    expect(host!.querySelector(".kx-add-panel .kx-inline-error")!.textContent).toBe("The library is open in EndNote and locked");
    expect(host!.querySelectorAll(".kx-add-library")).toHaveLength(2);
  });
});

describe("the .bib panel", () => {
  it("links a chosen file with its collection and options, or imports it once", async () => {
    const requests: unknown[] = [];
    const listen = (e: Event) => requests.push((e as CustomEvent).detail);
    window.addEventListener("key:open-bib-import", listen);
    let links: unknown[] = [];
    const invoke = invokeWith({
      store_bib_links: () => ({ links }),
      store_bib_link: ({ path, collectionId, options }) => {
        const link = { id: "l1", path, name: "library.bib", collectionId, options, exists: true, syncedAt: Date.now() };
        links = [link];
        return link;
      },
      store_bib_sync: () => ({ ran: true, links: [{ id: "l1", report: { added: 80 } }] }),
    });
    bridge.choosePath.mockResolvedValueOnce("/Users/someone/papers/library.bib");
    await sheet(invoke);
    await click(host!.querySelector('.kx-add-tile[data-manager="bib"]'));
    expect(host!.querySelector(".kx-add-panel h3")!.textContent).toBe("Link your .bib file");
    expect(button("Link file")!.disabled).toBe(true);
    await click(button("Choose a .bib file…"));
    const select = host!.querySelector<HTMLSelectElement>('select[aria-label="Collection"]')!;
    await act(async () => {
      select.value = "c1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(host!.querySelector('input[aria-label="Remove what is deleted from the file"]'));
    await click(button("Link file"));
    await settle(10);
    expect(calls.find(([c]) => c === "store_bib_link")![1]).toEqual({ path: "/Users/someone/papers/library.bib", collectionId: "c1", options: { writeBack: true, addNew: false, removeDeleted: true } });
    expect(calls.some(([c, a]) => c === "store_bib_sync" && a.id === "l1" && a.force === true)).toBe(true);
    expect(host!.querySelector('.kx-add-status[data-state="ok"]')!.textContent).toBe("Linked “library.bib”. 80 added.");
    expect(host!.querySelector("#kx-add-bib-linked")).toBeTruthy();

    bridge.choosePath.mockResolvedValueOnce("/Users/someone/papers/other.bib");
    await click(button("Import once instead…"));
    expect(requests).toEqual([{ workspaceId: "w1", collectionId: undefined, paths: ["/Users/someone/papers/other.bib"] }]);
    window.removeEventListener("key:open-bib-import", listen);
  });

  it("offers a plain import when linking is not available", async () => {
    await sheet(invokeWith());
    await click(host!.querySelector('.kx-add-tile[data-manager="bib"]'));
    await settle(10);
    const panel = host!.querySelector(".kx-add-panel")!;
    expect(panel.textContent).toContain("not available in this version of Key yet");
    expect(button("Import a .bib file…", panel)).toBeTruthy();
    expect(button("Link file", panel)).toBeUndefined();
  });
});

describe("what is left of the old Add menu", () => {
  it("makes a blank reference from the sheet's footer", async () => {
    await sheet(invokeWith());
    await click(button("New blank reference"));
    expect(props.onBlank).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Settings for EndNote and linked .bib files", () => {
  it("shows what is followed and stops it; shows nothing when the host lacks the commands", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let status: Args = { configured: true, path: "/Users/someone/Documents/My EndNote Library.enl", name: "My EndNote Library", syncedAt: Date.now() - 120_000 };
    const invoke = invokeWith({
      store_endnote_status: () => status,
      store_endnote_configure: (args) => {
        status = args.remove ? { configured: false } : { ...status, enabled: args.enabled };
        return status;
      },
    });
    await render(<EndNoteSettings invoke={invoke as never} workspaceId="w1" />);
    expect(host!.textContent).toContain("Following “My EndNote Library”");
    expect(host!.textContent).toContain("Last updated 2 minutes ago.");
    await click(button("Pause"));
    expect(calls.find(([c]) => c === "store_endnote_configure")![1]).toEqual({ enabled: false });
    expect(button("Resume")).toBeTruthy();
    await click(button("Stop following…"));
    expect(calls.filter(([c]) => c === "store_endnote_configure")[1][1]).toEqual({ remove: true });
    expect(host!.textContent).toContain("Not set up.");
    act(() => root?.unmount());
    host?.remove();

    await render(
      <>
        <EndNoteSettings invoke={invokeWith() as never} workspaceId="w1" />
        <BibLinksSettings invoke={invokeWith() as never} workspaceId="w1" />
      </>,
    );
    expect(host!.textContent).toBe("");
    confirm.mockRestore();
  });

  it("lists linked .bib files with pause and unlink", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let links: Args[] = [{ id: "l1", path: "/Users/someone/papers/library.bib", name: "library.bib", options: { writeBack: true, addNew: false, removeDeleted: false }, exists: true, syncedAt: Date.now() - 60_000 }];
    const invoke = invokeWith({
      store_bib_links: () => ({ links }),
      store_bib_link_update: ({ id, paused }) => (links = links.map((l) => (l.id === id ? { ...l, paused } : l)))[0],
      store_bib_unlink: ({ id }) => ((links = links.filter((l) => l.id !== id)), {}),
    });
    await render(<BibLinksSettings invoke={invoke as never} workspaceId="w1" />);
    expect(host!.textContent).toContain("~/papers/library.bib · both ways · In step, last synced 1 minute ago.");
    await click(button("Pause"));
    expect(calls.find(([c]) => c === "store_bib_link_update")![1]).toEqual({ id: "l1", paused: true });
    await click(button("Unlink…"));
    expect(calls.find(([c]) => c === "store_bib_unlink")![1]).toEqual({ id: "l1" });
    expect(host!.textContent).toContain("None linked.");
    confirm.mockRestore();
  });
});

describe("reference-managers-api words", () => {
  it("tells a missing command from a real error", () => {
    expect(isMissingCommand(Error("Unknown command store_endnote_status"))).toBe(true);
    expect(isMissingCommand("Error: unknown variant `store_bib_links`")).toBe(true);
    expect(isMissingCommand(Error("The library is locked"))).toBe(false);
    expect(unavailable(Error("Unknown command x"), "Linking a .bib file")).toBe("Linking a .bib file is not available in this version of Key yet.");
    expect(unavailable(Error("The library is locked"), "x")).toBe("The library is locked");
  });
  it("writes status lines", () => {
    expect(endnoteReportLine({ added: 0, updated: 0, unchanged: 12, trashed: 0, collections: 0, notes: 0, linkedFiles: 0, missingFiles: 0, conflictCount: 0, conflicts: [] })).toBe("Nothing changed");
    expect(endnoteLine({ configured: true, enabled: false })).toMatch(/^Paused\./);
    expect(endnoteLine({ configured: true, message: "The library file was not found" })).toBe("The library file was not found");
    expect(bibLinkLine({ id: "l", path: "/x.bib", name: "x.bib", options: { writeBack: true, addNew: false, removeDeleted: false }, exists: false })).toMatch(/^The file is not where it was/);
  });
});
