// Development-only specimen: the library table and list with site and journal icons, and a
// source's inspector. Icons are real store files made by `key-favicons` (scripts/icon-specimen.cjs).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { DatabaseView } from "./DatabaseView";
import { useSourceColumns } from "./library-columns";
import { SourceRow } from "./ReferenceLibrary";
import SourcePage from "./SourcePage";
import type { Invoke, Source } from "./library-api";
import type { DatabaseViewState } from "./database-view-model";
import type { IconRef } from "./source-icon";
import "./chrome-tokens.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
import "./reference-library.css";
import "./database-view.css";
import "./library.css";
import "./item-page.css";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
const view = params.get("view") ?? "table";
document.documentElement.dataset.theme = theme;
// Chromium has no key-media scheme here: icon URLs load from the specimen's copy of the store.
// The store shards by the hash's first two hex digits.
const local = (value: unknown) => String(value).replace(/^key-media:\/\/icons\/(..)/, "./icons/$1/$1");
const setAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name: string, value: string) {
  return setAttribute.call(this, name, name === "src" ? local(value) : value);
};
const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
Object.defineProperty(HTMLImageElement.prototype, "src", { ...src, set(value: string) { src.set!.call(this, local(value)); } });
const icons = (window as unknown as { ICONS: Record<string, IconRef> }).ICONS;

const base = { creators: [], tags: [], collections: [], properties: {}, starred: false, indexStatus: "ready", indexedChunks: 1, indexTotal: 1, noteCount: 0, annotationCount: 0, addedAt: Date.now() - 3600_000, updatedAt: Date.now() };
const person = (family: string, given: string) => ({ family, given });
const sources = [
  { ...base, id: "s1", kind: "pdf", itemType: "article", title: "Highly accurate protein structure prediction", creators: [person("Jumper", "John"), person("Evans", "Richard")], year: 2021, containerTitle: "Journal of Structural Studies", publisher: "Meridian Press", doi: "10.5555/jss.2021.583", volume: "596", issue: "7873", pages: "583–589", siteIcon: icons.journal, containerIcon: icons.journal, publisherIcon: icons.publisher, addedAt: Date.now() - 2 * 3600_000 },
  { ...base, id: "s2", kind: "web", itemType: "article", title: "Attention over long documents", creators: [person("Vaswani", "Ana")], year: 2023, containerTitle: "Transactions on Learning", publisher: "Meridian Press", siteIcon: icons.publisher, containerIcon: icons.publisher, publisherIcon: icons.publisher, addedAt: Date.now() - 5 * 3600_000 },
  { ...base, id: "s3", kind: "web", itemType: "software", title: "pytorch/pytorch: Tensors and dynamic neural networks", creators: [person("Contributors", "PyTorch")], year: 2025, containerTitle: "Code host", siteIcon: icons["site-dark"], addedAt: Date.now() - 26 * 3600_000 },
  { ...base, id: "s4", kind: "web", itemType: "newspaper-article", title: "Night sky: the Pleiades return to evening view", creators: [person("Ridpath", "Ian")], year: 2026, containerTitle: "The Daily Chronicle", siteIcon: icons.news, containerIcon: icons.news, addedAt: Date.now() - 50 * 3600_000 },
  { ...base, id: "s5", kind: "video", itemType: "video", title: "But what is a neural network?", creators: [person("Sanderson", "Grant")], year: 2017, containerTitle: "", siteIcon: icons.video, addedAt: Date.now() - 80 * 3600_000 },
  { ...base, id: "s6", kind: "web", itemType: "webpage", title: "Observatory field notes", creators: [person("Lee", "Min")], year: 2024, containerTitle: "Field notes", siteIcon: icons["site-light"], addedAt: Date.now() - 120 * 3600_000 },
  { ...base, id: "s7", kind: "pdf", itemType: "article", title: "Sleep and memory consolidation: a review", creators: [person("Walker", "Matthew")], year: 2019, containerTitle: "Annals of Cognition", addedAt: Date.now() - 200 * 3600_000 },
] as unknown as Source[];

const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
  const id = (args as { id?: string } | undefined)?.id;
  if (command === "store_source") return (sources.find((s) => s.id === id) ?? sources[0]) as T;
  if (command === "store_facets") return { tags: [], itemTypes: [], kinds: [], years: [] } as T;
  if (command === "store_reading") return { status: "reading", manual: false } as T;
  if (["store_source_graph", "store_refresh", "store_zotero_plugin_status"].includes(command)) return null as T;
  if (["store_collections", "store_notes", "store_tags", "store_properties", "store_property_definitions", "library_annotations", "store_highlights", "store_full_texts", "store_facets", "store_highlight_uses"].includes(command)) return [] as T;
  return [] as T;
};
Object.assign(window, { key: { on: () => () => {}, tabAction: async () => null, appSettings: async () => ({ settings: { theme } }), nativeEditHistory: () => {} } });

function Library() {
  const [state, setState] = useState<DatabaseViewState>({ layout: view === "list" ? "list" : "table", columns: [{ id: "authors", width: 150 }, { id: "container", width: 230 }], sorts: [{ field: "added", descending: true }] });
  const columns = useSourceColumns({ definitions: [], collections: [], onCommit: () => {}, onEditProperty: () => {} });
  return (
    <section className="kx-library-list icon-specimen-library">
      <DatabaseView
        rows={sources}
        rowId={(s) => s.id}
        state={state}
        onChange={(patch) => setState((s) => ({ ...s, ...patch }))}
        columns={columns}
        label="Library, 7 items"
        isSelected={(s) => s.id === "s1"}
        isFocused={(s) => s.id === "s1"}
        onPointer={() => {}}
        onOpen={() => {}}
        renderListRow={(source, top, row) => <SourceRow key={source.id} source={source} top={top} selected={row.selected} focused={row.focused} zotero={null} onPointer={() => {}} onOpen={() => {}} onStar={() => {}} onDragStart={() => {}} />}
        renderCard={() => null}
      />
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <main className={`key-shell icon-specimen icon-specimen--${view}`}>{view === "inspector" ? <SourcePage invoke={invoke} workspaceId="specimen" sourceId={params.get("source") ?? "s1"} /> : <Library />}</main>,
);
