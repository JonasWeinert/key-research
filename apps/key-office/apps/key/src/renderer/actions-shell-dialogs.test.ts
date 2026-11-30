// Item 12: dialogs and other apps as explicit os.* calls (plugin architecture §2.11), the file
// imports and Link a folder as their library actions. Each typed request equals what main's
// shared implementation of the old preload call received, and the helper answers what that
// call answered.
import { beforeEach, expect, it } from "vitest";
import { shellUi } from "./actions-shell";
import { TEST_WINDOW_ID, legacyBridgeCall, legacyShellVerb } from "./test-action-host";
import { ADD_SOURCES_DIALOG, LINK_FOLDER_DIALOG } from "../shared/actions-os";

let sent: unknown[][] = [];
let chosen: string[] = ["/a.pdf"];
beforeEach(() => {
  sent = []; chosen = ["/a.pdf"];
  const global = globalThis as unknown as { window?: unknown }; global.window ??= globalThis;
  (window as unknown as { key: unknown }).key = {
    actionWindowId: () => TEST_WINDOW_ID,
    action: async (name: string, params: Record<string, unknown>) => {
      if (name.startsWith("library.")) { sent.push([name, params]); return name === "library.import.files" ? [{ id: "s2" }] : { id: "f", name: "Data" }; }
      const { windowId, ...request } = structuredClone(params);
      expect(windowId).toBe(TEST_WINDOW_ID);
      if (name === "os.dialog.open") { sent.push([name, request]); return { paths: chosen }; }
      if (name === "os.dialog.save") { sent.push([name, request]); return { path: "/a.bib" }; }
      const legacy = legacyBridgeCall(name, params);
      if (legacy) {
        sent.push([legacy.method, ...legacy.args]);
        const reply = legacy.method === "zoteroPlugin" ? (legacy.args[0] === "wake" ? null : { file: "/k.xpi" }) : legacy.method === "fileOpenIn" && legacy.args.length === 1 ? { apps: [], preferred: "default" } : undefined;
        return legacy.result(reply);
      }
      sent.push(legacyShellVerb(name, structuredClone(params)));
      return null;
    },
  };
});

it("asks the system's panels exactly as the preload's dialogs did, and imports through the library", async () => {
  expect(await shellUi.addFiles("w", undefined)).toEqual([{ id: "s2" }]);
  chosen = [];
  expect(await shellUi.addFiles("w", "c")).toEqual([]);
  expect(await shellUi.importPaths("w", ["/b.pdf"], "c")).toEqual([{ id: "s2" }]);
  expect(await shellUi.choosePath({ mode: "save", title: "Export references", defaultPath: "refs.bib", extensions: ["bib"] })).toBe("/a.bib");
  chosen = ["/m"];
  expect(await shellUi.choosePath({ mode: "folder", title: "Mirror the library to", defaultPath: undefined })).toBe("/m");
  expect(await shellUi.choosePath({ mode: "open", title: "Add model from file", filterName: "Models", extensions: ["onnx"], allowFolders: true })).toBe("/m");
  chosen = [];
  expect(await shellUi.choosePath({ mode: "open", title: "Import references", extensions: ["bib"] })).toBeNull();
  expect(await shellUi.choosePaths({ title: "Add to library", allowFolders: true })).toEqual([]);
  chosen = ["/data"];
  expect(await shellUi.linkFolder("w")).toEqual({ id: "f", name: "Data" });
  chosen = [];
  expect(await shellUi.linkFolder("w")).toBeNull();
  expect(sent).toEqual([
    ["os.dialog.open", ADD_SOURCES_DIALOG], ["library.import.files", { workspaceId: "w", paths: ["/a.pdf"], collectionId: null }],
    ["os.dialog.open", ADD_SOURCES_DIALOG],
    ["library.import.files", { workspaceId: "w", paths: ["/b.pdf"], collectionId: "c" }],
    ["os.dialog.save", { title: "Export references", defaultPath: "refs.bib", kinds: [{ name: "Bibliography", extensions: ["bib"] }] }],
    ["os.dialog.open", { title: "Mirror the library to", buttonLabel: "Choose", folders: "only" }],
    ["os.dialog.open", { title: "Add model from file", kinds: [{ name: "Models", extensions: ["onnx"] }], folders: true }],
    ["os.dialog.open", { title: "Import references", kinds: [{ name: "Bibliography", extensions: ["bib"] }] }],
    ["os.dialog.open", { title: "Add to library", multiple: true, folders: true }],
    ["os.dialog.open", LINK_FOLDER_DIALOG], ["library.folder.link", { workspaceId: "w", path: "/data" }],
    ["os.dialog.open", LINK_FOLDER_DIALOG],
  ]);
});

it("sends each other-app call's legacy arguments and answers its legacy result", async () => {
  expect(await shellUi.zoteroPlugin("wake")).toBeNull();
  expect(await shellUi.zoteroPlugin("status")).toEqual({ file: "/k.xpi" });
  expect(await shellUi.zoteroPlugin()).toEqual({ file: "/k.xpi" });
  expect(await shellUi.fileOpenIn("/a.csv")).toEqual({ apps: [], preferred: "default" });
  expect(await shellUi.fileOpenIn("/a.csv", "cursor")).toBeUndefined();
  expect(await shellUi.openPath("/a.csv")).toBeUndefined();
  expect(await shellUi.revealPath("/a.csv")).toBeUndefined();
  await shellUi.openUrl({ url: "https://x.example" });
  await shellUi.openUrl({ url: "https://x.example", placement: "split", fromViewId: "v" });
  await shellUi.openUrl({ url: "https://x.example", placement: "tab", fromViewId: "v" });
  await shellUi.openUrl({ url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } });
  await shellUi.openUrl({ url: "https://x.example", external: true });
  expect(sent).toEqual([
    ["zoteroPlugin", "wake"], ["zoteroPlugin", "status"], ["zoteroPlugin"],
    ["fileOpenIn", "/a.csv"], ["fileOpenIn", "/a.csv", "cursor"], ["openPath", "/a.csv"], ["revealPath", "/a.csv"],
    ["open-url", { url: "https://x.example" }],
    ["open-url", { url: "https://x.example", placement: "split", fromViewId: "v" }],
    // "tab" was never a placement main acts on: the same plain tab.
    ["open-url", { url: "https://x.example" }],
    ["open-url", { url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } }],
    ["open-url", { url: "https://x.example", external: true }],
  ]);
});

it("refuses a malformed call before sending anything", async () => {
  await expect(shellUi.revealPath("")).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  await expect(shellUi.openUrl({ url: "" })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  await expect(shellUi.openDialog({ folders: "yes" as never })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  expect(sent).toEqual([]);
});
