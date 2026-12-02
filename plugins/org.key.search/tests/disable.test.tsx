// @vitest-environment jsdom
// Turning org.key.search off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: the search tab, the activity bar's Search, the status bar's work item, the sidebar's
// model line and every seam the shell, the library, notes, PDF and web draw search through go at
// once; the palette still lists and runs commands; words are no longer lit up (plain text), the
// note pickers find nothing and indexing shows no progress. Turning it on brings all of it back
// without a reload. The kernel's and host's half is crates/key-search/tests/lifecycle.rs; a
// search tab's placeholder is contributions/plugin-off-view.test.tsx.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { activityItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { helpEntry } from "../../../apps/key-office/apps/key/src/renderer/help-content";
import { ActivityBanner, Highlight, SEARCH_OFF, filterTerms, hasMatch, queryPattern, searchGroups } from "../../../apps/key-office/apps/key/src/renderer/contributions/search";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: vi.fn(), off: vi.fn() } }));
// The palette's window draws in place (the shell's drawer host is not mounted here).
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", async (original) => ({
  ...(await original<object>()),
  GlobalDialog: ({ children }: { children: React.ReactNode }) => children,
}));
const asked: string[] = [];
(globalThis as { key?: object }).key = { on: () => () => {}, action: async (name: string) => void asked.push(name) };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
}, 120_000);

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetPluginsForTest();
});

const ID = "org.key.search";
const SEAMS = ["find", "picker", "text", "activity", "palette", "popup"];
const surfaces = () => ({
  views: views.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  status: statusItems.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  activity: activityItems.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  hosts: hosts.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  seams: SEAMS.filter((s) => !!seam(`org.key.search.${s}`)),
  help: !!helpEntry("search.what"),
});
const ON = { views: ["search"], status: ["work"], activity: ["search"], hosts: ["model-progress"], seams: SEAMS, help: true };

it("loads from the plugin index with every surface", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.search/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("turned off, takes every surface and seam away and the shell draws without it; on again, restores them", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual({ views: [], status: [], activity: [], hosts: [], seams: [], help: true });
  // The shell's pieces: plain text, no sections, no progress.
  expect(queryPattern("sleep")).toBeUndefined();
  expect(filterTerms([{ field: "title", value: "sleep", label: "sleep" }])).toBe("");
  expect(hasMatch("sleep", /sleep/)).toBe(false);
  expect(searchGroups()).toEqual([]);
  await act(async () => root.render(<><Highlight text="Sleep and memory" pattern={/sleep/gi} /><ActivityBanner status={{ activity: { batchTotal: 9, batchDone: 1 } } as never} /></>));
  expect(container.innerHTML).toBe("Sleep and memory");
  // The note pickers find nothing (and ask no host).
  const { noteSources } = await import("../../../apps/key-office/apps/key/src/renderer/note-sources");
  asked.length = 0;
  const sources = noteSources((async () => null) as never, "w");
  expect(await sources.searchItems("sleep")).toEqual([]);
  expect(await sources.searchItemsMore("sleep")).toEqual([]);
  expect(asked).toEqual([]);

  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual(ON);
  expect(queryPattern("sleep")).toBeInstanceOf(RegExp);
  expect(searchGroups()).toEqual(["titles", "text", "meaning"]);
  await act(async () => root.render(<Highlight text="Sleep and memory" pattern={/sleep/gi} />));
  expect(container.querySelector("mark")?.textContent).toBe("Sleep");
});

it("the palette lists and runs its commands while Search is off, and searches again once on", async () => {
  Element.prototype.scrollIntoView = () => {};
  const { default: Palette } = await import("../../../apps/key-office/apps/key/src/renderer/Palette");
  const ran: string[] = [];
  const commands = [{ id: "new-note", label: "New note", icon: "note" as const, run: () => void ran.push("new-note") }];
  const draw = () => root.render(<Palette invoke={(async () => null) as never} workspaceId="w" label="Commands" placeholder="Type a command…" commands={commands} onPick={() => {}} onClose={() => {}} />);

  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: ID, enabled: false })));
  await act(async () => draw());
  const row = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("New note"));
  expect(row).toBeDefined();
  await act(async () => row!.click());
  expect(ran).toEqual(["new-note"]);
  // With no command matching, it says why nothing else is found.
  const input = container.querySelector("input")!;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, "zzz");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.querySelector(".kx-found-empty")?.textContent).toBe("No command matches “zzz”");

  // With no commands at all, it says Search is off; on again, it offers to search.
  const bare = () => root.render(<Palette invoke={(async () => null) as never} workspaceId="w" label="Open quickly" placeholder="Open…" onPick={() => {}} onClose={() => {}} />);
  await act(async () => root.render(null));
  await act(async () => bare());
  expect(container.querySelector(".kx-found-empty")?.textContent).toBe(SEARCH_OFF);
  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: ID, enabled: true })));
  expect(container.querySelector(".kx-found-empty")?.textContent).toBe("Type to search notes, sources, highlights, canvases and pages");
});
