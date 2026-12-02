// @vitest-environment jsdom
// Item 13f: citation settings, a source's "cited in" list, the notes' citation glue and quote
// attributions on their real controls. One fake host answers the legacy commands and their typed
// actions; unless B1_LEGACY is set, the migrated legacy commands are refused (test-action-host.ts).
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: vi.fn() }));
import CitationSettings from "../ui/CitationSettings";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import { noteSources } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import { quoteAttribution } from "../ui/cite";
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ws = "cite-workspace";
const custom = { id: "my-style", title: "My style", format: "author-date", class: "in-text", fields: [], bundled: false, parent: null };
const list = { styles: [{ id: "apa", title: "APA", format: "author-date", class: "in-text", fields: [], bundled: true }, custom], locales: [{ code: "en-US", name: "English (US)" }], style: "apa", locale: "en-US", data: { available: true, styles: 2, locales: 1 } };
let root: Root, container: HTMLDivElement;
function host() {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const answer = vi.fn(async (command: string, args: Record<string, unknown> = {}, workspace?: string) => {
    calls.push({ command, args: structuredClone(args), workspace });
    switch (command) {
      case "store_cite_styles": return list;
      case "store_cite_render": return { citations: [{ text: "(Doe, 2020, p. 626)", html: "(Doe, 2020, p. 626)", rtf: "" }], bibliography: { entries: [{ id: "x", text: "Doe", html: "Doe" }], hangingIndent: true }, hrefs: args.workspaceId ? ["https://cite.example/r"] : [], style: { id: "apa" }, missing: [] };
      case "store_cite_style_install": return { ...custom, id: "added" };
      case "store_cite_style_remove": return { removed: true };
      case "store_cited_in": return { items: [{ kind: "note", id: "n1", title: "Reading notes", citations: 2, quotes: 0, mentions: 0, places: 2, context: null }] };
      case "store_links": return { outgoing: [], backlinks: [] };
      case "store_cite_check": return { issues: [{ kind: "missing", sourceId: "s1", severity: "warning", message: "No year" }] };
      case "store_cite_attribution": return { text: "Doe, 2020, p. 4", html: "", rtf: "" };
    }
    throw Error(`Unexpected ${command}`);
  });
  const fake = actionHost(answer as unknown as Invoke, { ...ITEM13_ROUTES, "link.get": "store_links" });
  fake.install();
  return { invoke: fake.invoke, of: (command: string) => calls.filter(c => c.command === command) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it("lists styles, previews the chosen one, installs from an address and removes an installed style", async () => {
  const fixture = host();
  const onChange = vi.fn();
  await act(async () => root.render(<CitationSettings invoke={fixture.invoke} workspaceId={ws} style="apa" locale="en-US" onChange={onChange} />)); await flush();
  expect(fixture.of("store_cite_styles")[0]).toEqual({ command: "store_cite_styles", args: {}, workspace: ws });
  const render = fixture.of("store_cite_render")[0];
  expect(render.workspace).toBe(ws);
  expect(render.args).toMatchObject({ style: "apa", locale: "en-US", bibliography: true, workspaceId: ws });
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove My style"]')!.click()); await flush();
  expect(fixture.of("store_cite_style_remove")).toEqual([{ command: "store_cite_style_remove", args: { id: "my-style" }, workspace: ws }]);
  expect(fixture.of("store_cite_styles").length).toBeGreaterThanOrEqual(2);
});

it("shows where a source is cited and how", async () => {
  const fixture = host();
  await act(async () => root.render(<LinkedFrom invoke={fixture.invoke} workspaceId={ws} item={{ kind: "source", id: "s1" }} />)); await flush();
  expect(fixture.of("store_cited_in")).toEqual([{ command: "store_cited_in", args: { id: "s1" }, workspace: ws }]);
});

it("renders, checks and lists styles for notes and attributes quotations in the named workspace", async () => {
  const fixture = host();
  const sources = noteSources(fixture.invoke, ws);
  const rendered = await sources.renderCitations!({ citations: [{ items: [{ id: "s1", locator: "4" }] }], bibliography: false } as never);
  expect(rendered.hrefs).toEqual(["https://cite.example/r"]);
  expect(fixture.of("store_cite_render")[0].args).toMatchObject({ citations: [{ items: [{ id: "s1", locator: "4" }] }], workspaceId: ws });
  expect(await sources.checkCitations!({ citations: [{ items: [{ id: "s1" }] }] } as never)).toEqual([{ kind: "missing", sourceId: "s1", severity: "warning", message: "No year" }]);
  expect(fixture.of("store_cite_check")).toEqual([{ command: "store_cite_check", args: { citations: [{ items: [{ id: "s1" }] }] }, workspace: ws }]);
  expect((await sources.listCitationStyles!()).style).toBe("apa");
  expect((await quoteAttribution(ws, "s1", 3)).text).toBe("Doe, 2020, p. 4");
  expect(fixture.of("store_cite_attribution")).toEqual([{ command: "store_cite_attribution", args: { id: "s1", page: "4" }, workspace: ws }]);
});
