// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { routePaths } from "../ui/AddSheet";
import { strictActions } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { bridge, button, calls, click, drop, field, host, invokeWith, paste, press, props, render, root, settle, sheet, tokens, type, type Args, type Handler } from "../../../apps/key-office/apps/key/src/renderer/__tests__/add-sheet-harness";
// The reference managers' tiles are their plugins' contributions, as in the app.
import "../../../apps/key-office/apps/key/src/renderer/plugin-index";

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


describe("what is left of the old Add menu", () => {
  it("makes a blank reference from the sheet's footer", async () => {
    await sheet(invokeWith());
    await click(button("New blank reference"));
    expect(props.onBlank).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

