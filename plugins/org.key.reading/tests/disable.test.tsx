// @vitest-environment jsdom
// Turning org.key.reading off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: its seam leaves at once, so the library offers no To read or Recently read
// view, a source's bar and a selection show no status control and the Status column shows the
// status as text; main's half stops, so readers report nothing and the extension's saves go to
// the library only; turning it on brings all of it back without a reload. The kernel's and the
// host's halves are tested in crates/key-reading/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { useSourceColumns } from "../../../apps/key-office/apps/key/src/renderer/library-columns";
import { browserExtensionApi } from "../../../apps/key-office/apps/key/src/main/browser-bridge/sources";
import type { ReadingUi } from "../ui/api";
import type { ReadingEventsSeam, ReadingListSeam } from "../main/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string) => {
    asked.push(name);
    if (name === "library.reading.get") return { status: "reading", manual: false, pagesRead: 2, pageCount: 9, readAt: Date.now() };
    return null;
  }),
};
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const READING = "org.key.reading";
const ui = () => seam<ReadingUi>("org.key.reading.status");

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.reading/ui/index.tsx"))).toBe(true);
  expect(ui()?.views).toEqual([["toread", "To read"], ["recent", "Recently read"]]);
});

it("hides the reading list's views and controls while it is off, keeps the status as text, and restores them", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const source = { id: "a", title: "A paper", readState: "read" } as never;
  function Bar() {
    const reading = useSeam<ReadingUi>("org.key.reading.status");
    const columns = useSourceColumns({ definitions: [], collections: [], onCommit: () => {}, onEditProperty: () => {}, reading: { invoke: (async () => null) as never, workspaceId: "w1" } });
    const status = columns.find((c) => c.id === "reading")!;
    return (
      <>
        <div data-testid="bar">{reading && <reading.SourceStatus invoke={(async () => null) as never} workspaceId="w1" sourceId="a" />}</div>
        <div data-testid="cell">{status.render(source)}</div>
      </>
    );
  }
  const draw = () => act(async () => root.render(<Bar />));
  await draw();
  await act(async () => {});
  expect(host.querySelector("[data-testid=bar] .kx-reading-status")?.getAttribute("aria-label")).toBe("Reading status: In progress");
  expect(host.querySelector("[data-testid=cell] .kx-reading-status")).not.toBeNull();

  await kernelPlugins.setEnabled({ pluginId: READING, enabled: false });
  expect(isPluginEnabled(READING)).toBe(false);
  expect(ui()).toBeUndefined();
  await draw();
  expect(host.querySelector(".kx-reading-status")).toBeNull();
  // The library's own field stays: the Status column reads it as text.
  expect(host.querySelector("[data-testid=cell]")?.textContent).toBe("Read");
  // The library's seams are untouched.
  expect(seam("org.key.library.items")).toBeDefined();

  await kernelPlugins.setEnabled({ pluginId: READING, enabled: true });
  expect(ui()?.views.map(([scope]) => scope)).toEqual(["toread", "recent"]);
  await draw();
  await act(async () => {});
  expect(host.querySelectorAll(".kx-reading-status")).toHaveLength(2);
  await act(async () => root.unmount());
  host.remove();
});

it("stops main's half: readers report nothing and the extension saves to the library only, then both return", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: reading } = await import("../main/plugin");
  const ran: [string, Record<string, unknown>][] = [];
  const replyAs = vi.fn(async (_caller: unknown, name: string, params: Record<string, unknown>) => {
    ran.push([name, params]);
    return { ok: true, result: { status: "reading" } };
  });
  const plugins = new MainPlugins([reading]);
  await plugins.activate(() => ({ catalogue: { replyAs } }) as never);
  const events = () => plugins.service<ReadingEventsSeam>("org.key.reading.events");
  const list = () => plugins.service<ReadingListSeam>("org.key.reading.list");
  const view = { id: "pdf:w1:hash", workspaceId: "w1", source: { hash: "hash" } };
  events()!.report(view, { pageIndex: 0, pageCount: 3 }, () => {});
  await Promise.resolve();
  expect(ran.at(-1)).toEqual(["library.reading.event", { workspaceId: "w1", id: "hash", kind: "open", page: 0, pageCount: 3 }]);
  expect(replyAs.mock.calls[0][0]).toEqual({ kind: "plugin", pluginId: READING });

  // The extension's save: on the reading list while it is on.
  const save = (readingList: () => ReadingListSeam | undefined) =>
    browserExtensionApi({ invoke: vi.fn(async () => ({})) as never, action: (async (name: string) => (name === "library.web.save" ? { id: "s", source: { id: "s", kind: "web" } } : {})) as never, workspace: () => ({ id: "w1", name: "Research" }), changed() {}, readingList });
  const clip = { workspaceId: "w1", url: "https://example.org/a", kind: "page", html: "<p>a</p>", title: "A", draft: { patch: {}, tags: [], note: "", savePdf: false, readingList: true } } as never;
  expect(await save(list).save!(clip)).toMatchObject({ readingList: true });
  expect(ran.at(-1)).toEqual(["library.reading.set", { workspaceId: "w1", ids: ["s"], status: "unread" }]);

  await plugins.stateChanged({ id: READING, state: "disabled" });
  expect(events()).toBeUndefined();
  expect(list()).toBeUndefined();
  const before = ran.length;
  expect(await save(list).save!(clip)).not.toHaveProperty("readingList");
  expect(await save(list).info!()).toMatchObject({ readingList: false });
  expect(ran.length).toBe(before);

  await plugins.stateChanged({ id: READING, state: "enabled" });
  // A reader open before counts as opened again.
  events()!.report(view, { pageIndex: 1, pageCount: 3 }, () => {});
  await Promise.resolve();
  expect(ran.at(-1)?.[1]).toMatchObject({ kind: "open", page: 1 });
  expect(await save(list).info!()).toMatchObject({ readingList: true });
  await plugins.stop();
});
