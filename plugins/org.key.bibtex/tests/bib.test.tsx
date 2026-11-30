// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { bridge, button, calls, click, drop, host, invokeWith, props, render, root, settle, sheet, type Args, type Handler } from "../../../apps/key-office/apps/key/src/renderer/__tests__/add-sheet-harness";
import { BibLinksSettings, bibLinkLine } from "../ui/settings";
// The .bib tile and panel are this plugin's contribution to the Add sheet.
import "../ui/index";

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


describe("Settings for linked .bib files", () => {
  it("shows nothing when the host lacks the commands", async () => {
    await render(<BibLinksSettings invoke={invokeWith() as never} workspaceId="w1" />);
    expect(host!.textContent).toBe("");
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


describe(".bib words", () => {
  it("writes status lines", () => {
    expect(bibLinkLine({ id: "l", path: "/x.bib", name: "x.bib", options: { writeBack: true, addNew: false, removeDeleted: false }, exists: false })).toMatch(/^The file is not where it was/);
  });
});
