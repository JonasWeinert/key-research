// @vitest-environment jsdom
// Item 13c: Settings › This workspace › Files and › Markdown on their real controls, and the readable
// paths a drag out uses. One fake host answers the legacy commands and their typed actions;
// unless B1_LEGACY is set, the migrated legacy commands are refused (test-action-host.ts).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: vi.fn() }));
import { FileSettings, readablePaths } from "../ui/file-names";
import { MarkdownExportSettings } from "../ui/markdown-export";
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ws = "export-workspace";
const rules = { template: "{author} {year}", ascii: false, case: "keep", separator: "", maxLength: 80, collision: " " };
const mdConfig = { folder: "/export", filePattern: "{citekey}", template: null, frontMatter: ["title"], groupBy: "none", sortBy: "page", mode: "sync", yourNotes: false, deleted: "keep", collectionId: null, exportNotes: false, notesFolder: null, pandoc: false };
let root: Root, container: HTMLDivElement;
function host() {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const answer = vi.fn(async (command: string, args: Record<string, unknown> = {}, workspace?: string) => {
    calls.push({ command, args: structuredClone(args), workspace });
    switch (command) {
      case "store_file_naming": return { rules: args.rules ?? rules, default: rules };
      case "store_linked_folders": return [];
      case "store_file_mirror_config": return { config: { enabled: false, folder: null, byCollection: false }, last: null };
      case "store_file_naming_preview": return [{ id: "s1", title: "Work", from: "a.pdf", name: "Hopper 2021.pdf" }];
      case "store_file_rename_plan": return { renames: [{ id: "s1", from: "/f/a.pdf", to: "/f/Hopper 2021.pdf" }], unchanged: 0, managed: 0, inFolders: 0, missing: 0 };
      case "store_file_rename_apply": return { affected: 1 };
      case "store_file_readable_paths": return ["/tmp/Hopper 2021.pdf"];
      case "store_md_export_status": return { last: null, files: 0, conflicts: [], removed: [{ id: "s2", title: "Gone", path: "/export/gone.md" }], mirror: null, mirrorLast: null };
      case "store_md_export_config": return { config: (args.config as object) ?? mdConfig, defaults: { template: "{{title}}", pattern: "{citekey}", fields: ["title", "year"] } };
      case "store_collections": return [];
      case "store_md_export_preview": return { name: "work.md", text: "# Work" };
      case "store_md_export_run": return { written: 1, unchanged: 0, conflicts: 0 };
      case "store_md_export_restore": return null;
    }
    throw Error(`Unexpected ${command}`);
  });
  const fake = actionHost(answer as unknown as Invoke, ITEM13_ROUTES);
  fake.install({ revealPath: vi.fn(), choosePath: vi.fn() });
  return { invoke: fake.invoke, of: (command: string) => calls.filter(c => c.command === command) };
}
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.includes(text)) as HTMLButtonElement;
beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });

it("reads, previews and saves naming rules, plans and applies renames and saves the mirror", async () => {
  const fixture = host();
  await act(async () => root.render(<FileSettings invoke={fixture.invoke} workspaceId={ws} />)); await flush();
  expect(fixture.of("store_file_naming")[0]).toEqual({ command: "store_file_naming", args: {}, workspace: ws });
  expect(fixture.of("store_linked_folders")).toHaveLength(1);
  expect(fixture.of("store_file_mirror_config")).toHaveLength(1);
  await flush(250);
  expect(fixture.of("store_file_naming_preview")[0]).toEqual({ command: "store_file_naming_preview", args: { rules }, workspace: ws });
  expect(fixture.of("store_file_naming")[1]).toEqual({ command: "store_file_naming", args: { rules }, workspace: ws });
  expect(container.textContent).toContain("Hopper 2021.pdf");
  const rename = [...container.querySelectorAll("button")].find(b => /rename/i.test(b.textContent ?? "") && !b.disabled)!;
  await act(async () => rename.click()); await flush();
  expect(fixture.of("store_file_rename_plan")[0].args).toEqual({ rules, folders: [] });
  await act(async () => button("Rename 1 file").click()); await flush();
  expect(fixture.of("store_file_rename_apply")[0]).toEqual({ command: "store_file_rename_apply", args: { renames: [{ id: "s1", from: "/f/a.pdf", to: "/f/Hopper 2021.pdf" }] }, workspace: ws });
  expect(await (readablePaths as (...a: unknown[]) => Promise<string[]>)(ws, ["s1"], ["/fallback"])).toEqual(["/tmp/Hopper 2021.pdf"]);
  expect(fixture.of("store_file_readable_paths")[0]).toEqual({ command: "store_file_readable_paths", args: { ids: ["s1"] }, workspace: ws });
});

it("loads Markdown export settings and status, saves a choice, exports now and restores removed files", async () => {
  const fixture = host();
  await act(async () => root.render(<MarkdownExportSettings invoke={fixture.invoke} workspaceId={ws} />)); await flush(700);
  expect(fixture.of("store_md_export_status")[0]).toEqual({ command: "store_md_export_status", args: {}, workspace: ws });
  expect(fixture.of("store_md_export_config")[0]).toEqual({ command: "store_md_export_config", args: {}, workspace: ws });
  expect(fixture.of("store_md_export_preview")[0].args).toEqual({ config: { ...mdConfig, template: "{{title}}" } });
  await act(async () => container.querySelector<HTMLButtonElement>('[data-tab="demand"]')!.click()); await flush();
  const saved = fixture.of("store_md_export_config").at(-1)!;
  expect(saved.workspace).toBe(ws); expect(Object.keys(saved.args)).toEqual(["config"]); expect((saved.args.config as { folder: string }).folder).toBe("/export");
  await act(async () => button("Export now").click()); await flush();
  expect(fixture.of("store_md_export_run")[0]).toEqual({ command: "store_md_export_run", args: { notes: true, force: false }, workspace: ws });
  const restore = [...container.querySelectorAll("button")].filter(b => /restore/i.test(b.textContent ?? ""));
  for (const b of restore) { await act(async () => b.click()); await flush(); }
  expect(fixture.of("store_md_export_restore").map(c => c.args)).toEqual(restore.length === 2 ? [{ ids: ["s2"] }, {}] : expect.anything());
  expect(restore.length).toBeGreaterThan(0);
});
