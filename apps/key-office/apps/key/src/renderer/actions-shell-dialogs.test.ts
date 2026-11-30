// Item 12: dialogs and other apps as explicit ui.* calls. Each typed request, read as its legacy
// preload call or tab verb (main's shared implementation), equals what the old call site sent,
// and the helper answers exactly what the legacy call answered.
import { beforeEach, expect, it } from "vitest";
import { shellUi } from "./actions-shell";
import { TEST_WINDOW_ID, legacyBridgeCall, legacyShellVerb } from "./test-action-host";

let sent: unknown[][] = [];
const replies: Record<string, unknown> = {
  addFiles: [{ id: "s1" }], importPaths: [{ id: "s2" }], choosePath: "/a.bib", choosePaths: ["/a.pdf"],
  fileOpenIn: { apps: [{ id: "default", title: "Default app" }], preferred: "default" }, invoke: { id: "f", name: "Data" },
};
beforeEach(() => {
  sent = [];
  const global = globalThis as unknown as { window?: unknown }; global.window ??= globalThis;
  (window as unknown as { key: unknown }).key = {
    actionWindowId: () => TEST_WINDOW_ID,
    action: async (name: string, params: Record<string, unknown>) => {
      const legacy = legacyBridgeCall(name, structuredClone(params));
      if (legacy) {
        sent.push([legacy.method, ...legacy.args]);
        const reply = legacy.method === "zoteroPlugin" ? (legacy.args[0] === "wake" ? null : { file: "/k.xpi" }) : legacy.method === "fileOpenIn" && legacy.args.length > 1 ? undefined : replies[legacy.method];
        return legacy.result(reply);
      }
      sent.push(legacyShellVerb(name, structuredClone(params)));
      return null;
    },
  };
});

it("sends each dialog and other-app call's legacy arguments and answers its legacy result", async () => {
  expect(await shellUi.addFiles("w", undefined)).toEqual([{ id: "s1" }]);
  await shellUi.addFiles("w", "c");
  expect(await shellUi.importPaths("w", ["/a.pdf"], undefined)).toEqual([{ id: "s2" }]);
  await shellUi.importPaths("w", ["/b.pdf"], "c");
  expect(await shellUi.choosePath({ mode: "save", title: "Export references", defaultPath: "refs.bib", extensions: ["bib"] })).toBe("/a.bib");
  await shellUi.choosePath({ mode: "folder", title: "Mirror the library to", defaultPath: undefined });
  expect(await shellUi.choosePaths({ title: "Add to library", allowFolders: true })).toEqual(["/a.pdf"]);
  expect(await shellUi.zoteroPlugin("wake")).toBeNull();
  expect(await shellUi.zoteroPlugin("status")).toEqual({ file: "/k.xpi" });
  expect(await shellUi.zoteroPlugin()).toEqual({ file: "/k.xpi" });
  expect(await shellUi.fileOpenIn("/a.csv")).toEqual(replies.fileOpenIn);
  expect(await shellUi.fileOpenIn("/a.csv", "cursor")).toBeUndefined();
  expect(await shellUi.openPath("/a.csv")).toBeUndefined();
  expect(await shellUi.revealPath("/a.csv")).toBeUndefined();
  expect(await shellUi.linkFolder("w")).toEqual({ id: "f", name: "Data" });
  await shellUi.openUrl({ url: "https://x.example" });
  await shellUi.openUrl({ url: "https://x.example", placement: "split", fromViewId: "v" });
  await shellUi.openUrl({ url: "https://x.example", placement: "tab", fromViewId: "v" });
  await shellUi.openUrl({ url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } });
  await shellUi.openUrl({ url: "https://x.example", external: true });
  expect(sent).toEqual([
    ["addFiles", "w", undefined], ["addFiles", "w", "c"], ["importPaths", "w", ["/a.pdf"], undefined], ["importPaths", "w", ["/b.pdf"], "c"],
    ["choosePath", { mode: "save", title: "Export references", defaultPath: "refs.bib", extensions: ["bib"] }],
    ["choosePath", { mode: "folder", title: "Mirror the library to" }],
    ["choosePaths", { title: "Add to library", allowFolders: true }],
    ["zoteroPlugin", "wake"], ["zoteroPlugin", "status"], ["zoteroPlugin"],
    ["fileOpenIn", "/a.csv"], ["fileOpenIn", "/a.csv", "cursor"], ["openPath", "/a.csv"], ["revealPath", "/a.csv"],
    ["invoke", "linked_folder_choose", {}, "w"],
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
  await expect(shellUi.choosePath({ mode: "pick" as never })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  expect(sent).toEqual([]);
});
