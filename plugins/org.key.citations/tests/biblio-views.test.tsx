// @vitest-environment jsdom
// Item 13e: bibliography import/export sheets, citation keys and automatic exports on their real
// controls. One fake host answers the legacy commands and their typed actions; unless B1_LEGACY
// is set, the migrated legacy commands are refused (test-action-host.ts).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: vi.fn() }));
import { BiblioSheets, openBibExport, openBibImport } from "../ui/BiblioSheets";
import { CitationKeyRow, CitationKeySettings, copyCitation } from "../ui/citation-keys";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { AutoExportSettings, autoExportSeam } from "../../org.key.bibtex/ui/auto-export";
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import type { Invoke, Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { React?: typeof React }).React = React;
const ws = "biblio-workspace";
const target = { id: "t1", collectionId: null, format: "bibtex", path: "/refs.bib", options: {}, lastWritten: 1, lastChecked: 1, lastError: null, count: 3 };
const report = (undone: boolean) => ({ id: "imp1", format: "bibtex", total: 1, added: 1, merged: 0, skipped: 0, flagged: [], skippedRows: [], errors: [], warnings: [], filesAttached: 0, filesMissing: 0, notesAdded: 0, collectionsCreated: 0, createdIds: ["s1"], undone });
let root: Root, container: HTMLDivElement;
function host() {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const answer = vi.fn(async (command: string, args: Record<string, unknown> = {}, workspace?: string) => {
    calls.push({ command, args: structuredClone(args), workspace });
    switch (command) {
      case "store_collections": return [];
      case "store_biblio_preview": return { format: "bibtex", formatLabel: "BibTeX", total: 1, rows: [{ line: 1, title: "Notes", creators: "Lovelace", year: 1843, itemType: "article", citationKey: "ada", fields: [], files: 0, notes: 0, duplicate: null }], fields: [], warnings: [], warningCount: 0, exactDuplicates: 0, possibleDuplicates: 0, filesFound: 0, filesMissing: 0, notes: 0, groups: [] };
      case "store_biblio_progress": return null;
      case "store_biblio_import": return report(false);
      case "store_biblio_undo": return report(true);
      case "store_biblio_export": return { text: "@article{ada}", count: 1 };
      case "store_biblio_copy": return "@article{ada}";
      case "store_citation_key_pattern": return { pattern: args.pattern ?? "auth.lower + year", default: "auth.lower + year", changed: 2 };
      case "store_citation_key_preview": return { valid: true, error: null, examples: [["Notes", "lovelace1843"]] };
      case "store_citation_key_set": case "store_citation_key_pin": case "store_citation_key_regenerate": return null;
      case "store_autoexport_targets": return [target];
      case "store_autoexport_run": return [target];
      case "store_autoexport_remove": return true;
      case "store_autoexport_save": return { ...target, id: "t2" };
    }
    throw Error(`Unexpected ${command}`);
  });
  const fake = actionHost(answer as unknown as Invoke, ITEM13_ROUTES);
  fake.install({ choosePath: vi.fn(async () => "/out/refs.bib"), revealPath: vi.fn() });
  return { invoke: fake.invoke, of: (command: string) => calls.filter(c => c.command === command) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.includes(text)) as HTMLButtonElement;
beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
  localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });

it("previews, imports and undoes a bibliography file in the named workspace", async () => {
  const fixture = host();
  await act(async () => root.render(<BiblioSheets invoke={fixture.invoke} workspaceId={ws} />));
  await act(async () => openBibImport({ paths: ["/data/refs.bib"] })); await flush();
  expect(fixture.of("store_biblio_preview")[0]).toEqual({ command: "store_biblio_preview", args: { path: "/data/refs.bib", text: null, fileName: "refs.bib", format: null }, workspace: ws });
  await act(async () => button("Import 1 entry").click()); await flush();
  expect(fixture.of("store_biblio_import")[0].args).toMatchObject({ path: "/data/refs.bib", text: null, fileName: "refs.bib", format: "bibtex", options: expect.objectContaining({ duplicates: "skip" }) });
  expect(fixture.of("store_biblio_import")[0].workspace).toBe(ws);
  await act(async () => button("Undo import").click()); await flush();
  expect(fixture.of("store_biblio_undo")).toEqual([{ command: "store_biblio_undo", args: { id: "imp1" }, workspace: ws }]);
});

it("copies, exports and keeps a bibliography exported from the export sheet", async () => {
  const fixture = host();
  // "Keep exported…" is BibTeX files' (org.key.bibtex), through its seam.
  const unprovide = provideSeam("org.key.bibtex", "org.key.bibtex.autoExport", autoExportSeam);
  await act(async () => root.render(<BiblioSheets invoke={fixture.invoke} workspaceId={ws} />));
  await act(async () => openBibExport({})); await flush();
  await act(async () => button("Copy").click()); await flush();
  expect(fixture.of("store_biblio_export")[0]).toEqual({ command: "store_biblio_export", args: { format: "bibtex", options: expect.any(Object), scope: {} }, workspace: ws });
  await act(async () => button("Export…").click()); await flush();
  expect(fixture.of("store_biblio_export")[1].args).toMatchObject({ format: "bibtex", scope: {}, path: "/out/refs.bib" });
  await act(async () => button("Keep exported").click()); await flush();
  expect(fixture.of("store_autoexport_save")[0]).toEqual({ command: "store_autoexport_save", args: { target: { id: "", collectionId: null, format: "bibtex", path: "/out/refs.bib", options: expect.any(Object) } }, workspace: ws });
  unprovide();
});

it("edits, pins and regenerates a source's key and copies references", async () => {
  const fixture = host();
  const onChanged = vi.fn();
  const source = { id: "s1", title: "Notes", citationKey: "ada", citationKeyPinned: false } as unknown as Source;
  await act(async () => root.render(<CitationKeyRow invoke={fixture.invoke} workspaceId={ws} source={source} onChanged={onChanged} />));
  const input = container.querySelector<HTMLInputElement>('[aria-label="Citation key"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "lovelace"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.focus(); input.blur(); }); await flush();
  expect(fixture.of("store_citation_key_set")).toEqual([{ command: "store_citation_key_set", args: { id: "s1", key: "lovelace", pinned: true }, workspace: ws }]);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Regenerate citation key"]')!.click()); await flush();
  expect(fixture.of("store_citation_key_regenerate")).toEqual([{ command: "store_citation_key_regenerate", args: { ids: ["s1"] }, workspace: ws }]);
  const pin = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => /pin/i.test(b.getAttribute("aria-label") ?? b.title ?? ""))!;
  await act(async () => pin.click()); await flush();
  expect(fixture.of("store_citation_key_pin")).toEqual([{ command: "store_citation_key_pin", args: { id: "s1", pinned: true }, workspace: ws }]);
  expect(onChanged).toHaveBeenCalled();
  const copy = (copyCitation as (...a: unknown[]) => Promise<string>);
  expect(await copy(ws, ["s1"], "ris")).toBe("@article{ada}");
  expect(fixture.of("store_biblio_copy")).toEqual([{ command: "store_biblio_copy", args: { ids: ["s1"], format: "ris" }, workspace: ws }]);
});

it("reads and previews the key pattern, applies it and runs and removes automatic exports", async () => {
  vi.useFakeTimers();
  const fixture = host();
  vi.stubGlobal("confirm", () => true);
  await act(async () => root.render(<><CitationKeySettings invoke={fixture.invoke} workspaceId={ws} /><AutoExportSettings workspaceId={ws} /></>)); await flush();
  expect(fixture.of("store_citation_key_pattern")[0]).toEqual({ command: "store_citation_key_pattern", args: {}, workspace: ws });
  expect(fixture.of("store_autoexport_targets")[0]).toEqual({ command: "store_autoexport_targets", args: {}, workspace: ws });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); }); await flush();
  expect(fixture.of("store_citation_key_preview")[0]).toEqual({ command: "store_citation_key_preview", args: { pattern: "auth.lower + year" }, workspace: ws });
  const field = container.querySelector<HTMLInputElement>("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "auth + year"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); }); await flush();
  const apply = [...container.querySelectorAll("button")].find(b => /regenerate|generate/i.test(b.textContent ?? "")) ?? [...container.querySelectorAll("button")].find(b => /use|save|apply/i.test(b.textContent ?? ""))!;
  await act(async () => apply.click()); await flush();
  expect(fixture.of("store_citation_key_pattern").at(-1)!.args).toMatchObject({ pattern: "auth + year" });
  const runNow = [...container.querySelectorAll("button")].find(b => /export now|now/i.test(b.textContent ?? ""))!;
  await act(async () => runNow.click()); await flush();
  expect(fixture.of("store_autoexport_run")).toEqual([{ command: "store_autoexport_run", args: { id: "t1" }, workspace: ws }]);
  const stop = [...container.querySelectorAll("button")].find(b => /stop|remove/i.test(b.textContent ?? "") || /stop|remove/i.test(b.getAttribute("aria-label") ?? ""))!;
  await act(async () => stop.click()); await flush();
  expect(fixture.of("store_autoexport_remove")).toEqual([{ command: "store_autoexport_remove", args: { id: "t1" }, workspace: ws }]);
});
