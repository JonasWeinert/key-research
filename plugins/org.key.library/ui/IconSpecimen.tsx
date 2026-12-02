// Development-only specimen: the library table and list with site and journal icons, and a
// source's inspector, as the production views draw them on the B1 specimen host. Icons are real store files made by `key-favicons` (scripts/icon-specimen.cjs).
import { createRoot } from "react-dom/client";
import ReferenceLibrary from "./ReferenceLibrary";
import SourcePage from "./SourcePage";
import { createActionSpecimenHost, specimenWorkspace } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import { installActionSpecimenHost } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-builders";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { IconRef } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import "../../../apps/key-office/apps/key/src/renderer/chrome-tokens.css";
import "@key/design-system/styles.css";
import "../../../apps/key-office/apps/key/src/renderer/design-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../../../apps/key-office/apps/key/src/renderer/chrome.css";
import "../../../apps/key-office/apps/key/src/renderer/shell.css";
import "../../../apps/key-office/apps/key/src/renderer/mac-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/reference-library.css";
import "../../../apps/key-office/apps/key/src/renderer/database-view.css";
import "./library.css";
import "../../../apps/key-office/apps/key/src/renderer/item-page.css";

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

// The production views on the deterministic in-memory host (no IPC, engines or network).
const host = createActionSpecimenHost({ sources });
installActionSpecimenHost(host);
localStorage.setItem("key.library.view", view === "list" ? "list" : "table");
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <main className={`key-shell key-ui-root icon-specimen icon-specimen--${view}`}>
    {view === "inspector"
      ? <SourcePage invoke={host.invoke} workspaceId={specimenWorkspace} sourceId={params.get("source") ?? "s1"} />
      : <ReferenceLibrary invoke={host.invoke} workspaceId={specimenWorkspace} workspaceName="Research" active refreshKey={0} onOpen={noop} onOpenHit={noop} onOpenNote={noop} />}
  </main>,
);
