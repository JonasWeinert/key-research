// @vitest-environment jsdom
// Turning org.key.notes off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: every notes surface goes at once (the note tab, the palette's New note and its ⌘⌥N,
// the `org.key.notes.editing` seam, so the activity bar's Notes reads Pages, Home and entity pages offer no
// New note, Send to offers no note, previews show a note's text and links to notes read as
// turned off, review v2's Insert sheet has no Note target), what is left keeps working (Markdown
// files and database rows stay editable as Markdown, unchanged), and turning it on brings all of
// it back without a reload. The kernel's and the host's halves are tested in
// crates/key-notes/tests/lifecycle.rs and tests/host.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { activityItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributedKeybindings } from "../../../apps/key-office/apps/key/src/renderer/contributions/keybindings";
import type { NotesEditing } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Plugin packages' .tsx sit outside the app and are compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;
// The preload bridge, as far as Home and previews use it: typed actions on a fake library.
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    asked.push(name);
    if (name === "library.source.list") return { ok: true, result: { items: [], total: 0, counts: { all: 0, ready: 0, indexing: 0, attention: 0 }, nextOffset: null } };
    if (name === "note.get") return { id: params.id, sourceId: null, title: "Spindles", body: "See [[Memory]].", createdAt: 1, updatedAt: 1 };
    return { ok: true, result: null };
  }),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const NOTES = "org.key.notes";
const owned = (point: { all(): readonly { owner: string; data: object }[] }) => point.all().filter((c) => c.owner === NOTES).length;
const surfaces = () => ({
  views: owned(views),
  palette: menus.all().some((c) => c.owner === NOTES && c.data.action === "new-note"),
  // The activity bar's Notes is the library's Pages: it stays, shown as Pages while notes is off.
  activity: activityItems.all().find((c) => c.owner === "org.key.library" && c.data.id === "pages")?.native.look?.()?.title ?? "Pages",
  editing: !!seam<NotesEditing>("org.key.notes.editing"),
});
const ON = { views: 1, palette: true, activity: "Notes", editing: true };
const OFF = { views: 0, palette: false, activity: "Pages", editing: false };

it("loads from the package through the shell's plugin index, with its key in its manifest", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.notes/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
  expect(contributedKeybindings().find((b) => b.command === "new-note")).toMatchObject({ owner: NOTES, keys: { mac: ["Meta+Alt+n"] } });
});

it("can be switched off as a core package, and hides every notes surface until it is on again", async () => {
  const listed = await kernelPlugins.list();
  expect(listed.find((p) => p.id === NOTES)).toMatchObject({ enabled: true, canDisable: true });
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: false });
  expect(isPluginEnabled(NOTES)).toBe(false);
  expect(surfaces()).toEqual(OFF);
  // What notes draws on stays: the library's, search's and canvas's seams.
  expect(seam("org.key.library.items")).toBeDefined();
  expect(seam("org.key.search.find")).toBeDefined();
  expect(seam("org.key.canvas.items")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("leaves Home and previews working without notes, and links to notes read as turned off", async () => {
  const { default: HomeView } = await import("../../../apps/key-office/apps/key/src/renderer/HomeView");
  const { describeItem, forgetItems, sendToNote } = await import("../../../apps/key-office/apps/key/src/renderer/item-actions");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = () => act(async () => root.render(<HomeView workspaces={[{ id: "w1", name: "Research" } as never]} active invoke={(async () => null) as never} openContent={() => {}} openSource={() => {}} importSources={() => {}} />));
  const tiles = () => [...host.querySelectorAll("button")].map((b) => b.textContent ?? "").filter((t) => /^(Import PDFs|New canvas|New note|Sources)/.test(t)).map((t) => t.replace(/(Import PDFs|New canvas|New note|Sources).*/, "$1"));

  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: false });
  await draw();
  expect(tiles()).toEqual(["Import PDFs", "New canvas", "Sources"]);
  forgetItems();
  asked.length = 0;
  expect(await describeItem((async () => null) as never, "w1", { kind: "note", id: "n1" })).toMatchObject({ kindLabel: "Note", exists: false, subtitle: "Notes is turned off in Settings › Plugins" });
  await expect(sendToNote((async () => null) as never, "w1", "n1", [{ kind: "source", id: "s1", title: "Sleep" }])).rejects.toThrow("Notes is turned off");
  expect(asked.filter((name) => name.startsWith("note."))).toEqual([]);

  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: true });
  await draw();
  expect(tiles()).toEqual(["Import PDFs", "New canvas", "New note", "Sources"]);
  forgetItems();
  expect(await describeItem((async () => null) as never, "w1", { kind: "note", id: "n1" })).toMatchObject({ kindLabel: "Note", title: "Spindles", exists: true, body: "See [[Memory]]." });
  await act(async () => root.unmount());
  host.remove();
});

it("keeps a Markdown file editable as Markdown while notes is off, its text unchanged", async () => {
  const { default: MarkdownFileEditor } = await import("../../../apps/key-office/apps/key/src/renderer/files/MarkdownFileEditor");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const saved: string[] = [];
  const text = "# Plan\n\nSee [[Memory]] and [the paper](key://source/s1) (Rivera, 2024).";
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: false });
  await act(async () => root.render(<MarkdownFileEditor invoke={(async () => null) as never} workspaceId="w1" text={text} readOnly={false} onChange={(t) => saved.push(t)} />));
  const area = host.querySelector<HTMLTextAreaElement>("textarea.kx-note-plain-source")!;
  expect(area.value).toBe(text);
  // Leaving without a change writes nothing back: the file stays as it was.
  await act(async () => area.dispatchEvent(new FocusEvent("blur", { bubbles: true })));
  expect(saved).toEqual([]);
  await act(async () => root.render(<MarkdownFileEditor invoke={(async () => null) as never} workspaceId="w1" text={text} readOnly onChange={() => {}} />));
  const { markdownToPlainText } = await import("../../../apps/key-office/apps/key/src/renderer/markdown-plain-text");
  expect(host.querySelector("p.kx-note-plain")?.textContent).toBe(markdownToPlainText(text));
  expect(host.querySelector("p.kx-note-plain")?.textContent).toContain("the paper");
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: true });
  expect(host.querySelector("textarea.kx-note-plain-source")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("drops the note places from other plugins' seams while off (review v2's Insert sheet reads them)", async () => {
  const editing = seam<NotesEditing>("org.key.notes.editing")!;
  expect(typeof editing.editorTargets).toBe("function");
  expect(typeof editing.onEditorTargets).toBe("function");
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: false });
  expect(seam<NotesEditing>("org.key.notes.editing")?.editorTargets() ?? []).toEqual([]);
  await kernelPlugins.setEnabled({ pluginId: NOTES, enabled: true });
  expect(seam<NotesEditing>("org.key.notes.editing")).toBe(editing);
});
