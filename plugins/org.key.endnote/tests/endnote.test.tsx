// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act } from "react";
import { bridge, button, calls, click, drop, host, invokeWith, props, render, root, settle, sheet, type Args, type Handler } from "../../../apps/key-office/apps/key/src/renderer/__tests__/add-sheet-harness";
import { isMissingCommand, unavailable } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { endnoteReportLine } from "../ui/api";
import { EndNoteSettings, endnoteLine } from "../ui/settings";
// The EndNote tile and panel are this plugin's contribution to the Add sheet.
import "../ui/index";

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


describe("Settings for EndNote", () => {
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

    await render(<EndNoteSettings invoke={invokeWith() as never} workspaceId="w1" />);
    expect(host!.textContent).toBe("");
    confirm.mockRestore();
  });

});

describe("EndNote's words", () => {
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
  });
});
