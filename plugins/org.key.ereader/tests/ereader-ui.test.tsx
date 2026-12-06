// @vitest-environment jsdom
// org.key.ereader in the renderer: the palette's Import KOReader highlights… runs the open panel
// and the typed import (a book no source matched is offered to its closest title), the item
// menu's Send to device asks for the device folder when there is none, Workspace Settings shows
// the folder, and switching the plugin off takes every entry away.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { contributedMenu, runEntry } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { itemWhenContext, type ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { onToast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { DeviceSettings } from "../ui/settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let calls: [string, Record<string, unknown>][] = [];
let folder: string | null = null;
const report = (sourceId?: string) =>
  sourceId
    ? { books: [{ book: { title: "Old Book", from: "/b/Old.sdr/metadata.epub.lua", highlights: 2 }, source: { id: sourceId, title: "Old Places" }, matchedBy: "chosen", result: { added: 2, alreadyThere: 0, anchored: 0, approximate: 0, byQuoteOnly: 2, skipped: 0 } }], added: 2, unmatched: 0, unreadable: [] }
    : {
        books: [
          { book: { title: "Sleep", from: "/b/Sleep.sdr/metadata.pdf.lua", highlights: 3 }, source: { id: "s1", title: "Why We Sleep" }, matchedBy: "checksum", result: { added: 2, alreadyThere: 1, anchored: 2, approximate: 0, byQuoteOnly: 0, skipped: 0 } },
          { book: { title: "Old Book", from: "/b/Old.sdr/metadata.epub.lua", highlights: 2 }, source: null, candidates: [{ id: "s2", title: "Old Places" }] },
        ],
        added: 2,
        unmatched: 1,
        unreadable: [],
      };
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    calls.push([name, params]);
    if (name === "os.dialog.open") return { paths: [params.folders === "only" ? "/Users/me/Dropbox/Boox" : "/b"] };
    if (name === "ereader.koreader.import") return report(params.sourceId as string | undefined);
    if (name === "ereader.device.folder") return { folder };
    if (name === "ereader.device.setFolder") return { folder: (folder = params.folder as string | null) };
    if (name === "ereader.device.send") return { folder, sent: [{ sourceId: "s1", title: "Why We Sleep", path: `${folder}/Walker - 2020 - Why We Sleep.pdf`, copied: true }], skipped: [{ sourceId: "n1", reason: "It has no PDF or EPUB file in the library" }] };
    return {};
  }),
};
const toasts: string[] = [];
onToast((t) => void toasts.push(t.message));

beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
beforeEach(() => {
  calls = [];
  toasts.length = 0;
  folder = null;
});
afterEach(resetPluginsForTest);

const itemCx = (ids: string[]): ItemMenuContext => ({ items: ids.map((id) => ({ item: { kind: "source", id } as ItemMenuContext["items"][0]["item"], title: id })), workspaceId: "w1", invoke: vi.fn() as unknown as ItemMenuContext["invoke"] });
const entry = (menu: "palette" | "item/context", action: string, cx?: ItemMenuContext) =>
  contributedMenu(menu, menu === "palette" ? { "workspace.open": true } : itemWhenContext(cx!)).find((e) => e.data.action === action);

it("imports from the palette and offers an unmatched book to its closest title", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const palette = entry("palette", "ereader-import-koreader")!;
  expect(palette.data.title).toBe("Import KOReader highlights…");
  await act(async () => void (await runEntry(palette, { workspaceId: "w1", panelOpen: () => false, togglePanel: () => {} })));
  expect(calls.map(([name]) => name)).toEqual(["os.dialog.open", "ereader.koreader.import", "ereader.koreader.import"]);
  expect(calls[1][1]).toEqual({ workspaceId: "w1", path: "/b" });
  expect(calls[2][1]).toEqual({ workspaceId: "w1", path: "/b/Old.sdr/metadata.epub.lua", sourceId: "s2" });
  expect(confirm.mock.calls[0][0]).toContain("“Old Places”");
  expect(toasts.at(-1)).toBe("Added 4 highlights to 2 sources. 1 already there. 2 not found on the page, kept by their text");
  confirm.mockRestore();
});

it("sends to the device, asking for the folder first, and shows it in settings", async () => {
  const send = entry("item/context", "ereader-send-to-device", itemCx(["s1", "n1"]))!;
  expect(entry("item/context", "ereader-import-koreader-into", itemCx(["s1", "n1"]))).toBeUndefined();
  await act(async () => void (await runEntry(send, itemCx(["s1", "n1"]))));
  expect(calls.map(([name]) => name)).toEqual(["ereader.device.folder", "os.dialog.open", "ereader.device.setFolder", "ereader.device.send"]);
  expect(calls[1][1]).toMatchObject({ folders: "only" });
  expect(calls[3][1]).toEqual({ workspaceId: "w1", sources: ["s1", "n1"] });
  expect(toasts.at(-1)).toBe("Sent “Why We Sleep” to ~/Dropbox/Boox. 1 source skipped: no PDF or EPUB file.");

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<DeviceSettings workspaceId="w1" />));
  expect(host.textContent).toContain("Send to device");
  expect(host.textContent).toContain("~/Dropbox/Boox");
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Forget")!.click());
  expect(host.textContent).toContain("Not chosen.");
  expect([...host.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Choose…"]);
  root.unmount();
});

it("goes while the plugin is off", async () => {
  expect(entry("item/context", "ereader-import-koreader-into", itemCx(["s1"]))).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: "org.key.ereader", enabled: false });
  expect(entry("palette", "ereader-import-koreader")).toBeUndefined();
  expect(entry("item/context", "ereader-send-to-device", itemCx(["s1"]))).toBeUndefined();
  await kernelPlugins.setEnabled({ pluginId: "org.key.ereader", enabled: true });
  expect(entry("palette", "ereader-import-koreader")).toBeDefined();
});
