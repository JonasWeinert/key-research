/** Eight builders using production views. Only their host and enclosing geometry are fixtures. */
import { Suspense, useEffect, useState, type ComponentType } from "react";
import { useSeam } from "./contributions/seams";
import type { LibrarySurfaces } from "../../../../../../plugins/org.key.library/ui/api";
import Inspector from "./Inspector";
import type { PdfReading } from "../../../../../../plugins/org.key.pdf/ui/api";
import { PlainMarkdown, useNotesEditing } from "./note-editing";
import { ContributedView } from "./contributions/views";
import { WebChrome } from "./contributions/hosts";
import { isPluginEnabled, kernelPlugins } from "./contributions/lifecycle";
import Settings, { type SettingsSection } from "./Settings";
import WorkspaceSettings from "./WorkspaceSettings";
import type { WorkspaceSettingsSection } from "./settings-catalog";
import { GlobalDrawerHost } from "./GlobalDrawer";
import { ItemLayer, itemMenuEntries, showMenu } from "./item-ui";
import { setShellContext } from "./item-actions";
import { sourceRef } from "./note-sources";
import type { AppSettings as SettingsValue } from "./library-api";
import cases from "./action-specimen-cases.json";
import { createActionSpecimenHost, specimenInfo, specimenNote, specimenRetractedId, specimenSettings, specimenSources, specimenWorkspace } from "./action-specimen-model";

export type ActionSpecimenHost = ReturnType<typeof createActionSpecimenHost>;
type Props = { host: ActionSpecimenHost };
const noop = () => {};
// The library's surfaces, through its seam (loaded with the plugins by shell-specimen's plugin index).
const useLibrary = () => useSeam<LibrarySurfaces>("org.key.library.surfaces");

function LibraryList({ host }: Props) {
  const library = useLibrary();
  return library && <library.ReferenceLibrary invoke={host.invoke} workspaceId={specimenWorkspace} workspaceName="Research" active refreshKey={0} onOpen={noop} onOpenHit={noop} onOpenNote={noop} />;
}
function SourceInspector({ host }: Props) {
  const library = useLibrary();
  return <div className="b1-specimen-inspectors">
    <div className="b1-specimen-source">{library && <library.SourcePage invoke={host.invoke} workspaceId={specimenWorkspace} sourceId={specimenSources[0].id} side={{ onClose: noop, onOpenPage: noop, onChanged: noop, onAgentFill: noop }} />}</div>
    <Inspector invoke={host.invoke} workspaceId={specimenWorkspace} items={[{ kind: "source", id: specimenSources[0].id, title: specimenSources[0].title! }]} onClose={noop} />
  </div>;
}
// org.key.pdf's reader, through its seam (loaded with the plugins by shell-specimen's plugin index).
function PdfToolbar() {
  const PdfReader = useSeam<PdfReading>("org.key.pdf.reading")?.PdfReader;
  return PdfReader ? <Suspense fallback={null}><PdfReader /></Suspense> : null;
}
function NotesEditor() {
  const [body, setBody] = useState(specimenNote.body);
  // org.key.notes's editor, through its seam (loaded with the plugins by shell-specimen's plugin index).
  const notes = useNotesEditing();
  return <div className="b1-specimen-note">{notes && <notes.NoteEditor value={body} onChange={setBody} searchSources={async () => specimenSources.map(sourceRef)} resolveSource={async id => specimenSources.find(source => source.id === id) && sourceRef(specimenSources.find(source => source.id === id)!)} onOpenSource={noop} />}</div>;
}
// The canvas is org.key.canvas's view (loaded with the plugins by shell-specimen's plugin index).
/** A canvas tab while org.key.canvas is turned off: the turned-off tab, offering to turn it on. */
function CanvasOff({ host }: Props) {
  turnOff("org.key.canvas");
  return <Canvas host={host} />;
}
/** A video's source page while org.key.media is off: the source stays, offering Open with Media. */
function MediaOff() {
  turnOff("org.key.media");
  const library = useLibrary();
  return <div className="b1-specimen-source">{library && <library.MediaOff kind="video" />}</div>;
}
/** A document tab while org.key.office is turned off: the turned-off tab, offering to turn it on
 *  (the document stays a file in the library). */
function DocumentOff({ host }: Props) {
  turnOff("org.key.office");
  return <ContributedView section="document" cx={{ invoke: host.invoke, workspaceId: specimenWorkspace, viewId: "specimen-document-view", spec: { path: "/Specimen/Documents/Thesis.docx" }, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {} }} />;
}
/** Plugins this specimen draws turned off (each image has its own window and storage). */
function turnOff(pluginId: string) {
  if (isPluginEnabled(pluginId)) void kernelPlugins.setEnabled({ pluginId, enabled: false });
}
/** A note in its own tab: org.key.notes's view, with its page header, properties and editor. */
/** Markdown shown as a note (a Markdown file, a database row's body) while org.key.notes is
 *  turned off: its Markdown, editable and unchanged (note-editing.tsx). */
function MarkdownNotesOff() {
  turnOff("org.key.notes");
  const [text, setText] = useState(specimenNote.body);
  return <div className="b1-specimen-note"><PlainMarkdown value={text} onChange={setText} className="kx-note-page-editor" /></div>;
}
/** A note tab while org.key.notes is turned off: the turned-off tab, offering to turn it on. */
function NotePageOff({ host }: Props) {
  turnOff("org.key.notes");
  return <NotePageView host={host} />;
}
function NotePageView({ host }: Props) { return <ContributedView section="note" cx={{ invoke: host.invoke, workspaceId: specimenWorkspace, viewId: "specimen-note-view", spec: { noteId: specimenNote.id }, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {} }} />; }
function Canvas({ host }: Props) { return <ContributedView section="canvas" cx={{ invoke: host.invoke, workspaceId: specimenWorkspace, viewId: "specimen-canvas-view", spec: { canvasId: "specimen-canvas" }, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {} }} />; }
function AppSettings({ host, initial = "general", extra }: Props & { initial?: SettingsSection; extra?: Partial<SettingsValue> }) {
  const [settings, setSettings] = useState<SettingsValue>({ ...specimenSettings, ...extra, theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light" });
  const [section, setSection] = useState<SettingsSection>(initial);
  return <><Settings section={section} onSection={setSection} invoke={host.invoke} workspaceId={specimenWorkspace} workspaces={[{ id: specimenWorkspace, name: "Research", root: "/fixture/Research" }]} settings={settings} info={specimenInfo} onSettings={patch => setSettings(previous => ({ ...previous, ...patch }))} onClose={noop} onShowWelcome={noop} onOpenLibrary={noop} onWorkspacesChanged={noop} /><GlobalDrawerHost /></>;
}
/** Settings › Plugins, and one plugin's page (the page Settings › Plugins reopens). */
function SettingsPlugins({ host }: Props) {
  sessionStorage.removeItem("key.settings.plugins.selected");
  return <AppSettings host={host} initial="plugins" />;
}
function SettingsPlugin({ host }: Props) {
  sessionStorage.setItem("key.settings.plugins.selected", "org.key.cli");
  return <AppSettings host={host} initial="plugins" />;
}
/** Settings › Accounts & API keys, with the database connectors' group. */
function SettingsServices({ host }: Props) {
  return <AppSettings host={host} initial="services" />;
}
/** Settings › Citations: the style picker, installed styles and citation links (org.key.citations). */
function SettingsCitations({ host }: Props) {
  return <AppSettings host={host} initial="citations" />;
}
/** The workspace's Export with Citations off: BibTeX files' automatic exports stay. */
function WorkspaceSettingsCiteOff({ host }: Props) {
  turnOff("org.key.citations");
  return <WorkspaceSettingsZotero host={host} initial="export" />;
}
/** The workspace's Export: automatic bibliography files, Markdown and the device folder. */
function WorkspaceSettingsExport({ host }: Props) {
  return <WorkspaceSettingsZotero host={host} initial="export" />;
}
/** The workspace's Sources: lookups, Find PDF, where new sources go, tags and people. */
function WorkspaceSettingsSources({ host }: Props) {
  return <WorkspaceSettingsZotero host={host} initial="sources" />;
}
/** Settings › Reading: reading mode, the PDF reader's options and Read Aloud. */
function SettingsReading({ host }: Props) {
  return <AppSettings host={host} initial="reading" />;
}
/** Settings › Privacy: what leaves this Mac, lookups and Key's browser's data. */
function SettingsPrivacy({ host }: Props) {
  return <AppSettings host={host} initial="privacy" />;
}
/** Settings › Key’s AI with Anthropic chosen and a key set (org.key.ai's gate). */
function SettingsAi({ host }: Props) {
  return <AppSettings host={host} initial="ai" />;
}
/** Settings › Web & browser: the catalogues, the web engines and the browser (org.key.web's gate). */
function SettingsWeb({ host }: Props) {
  return <AppSettings host={host} initial="web" />;
}
/** Settings › Search & indexing: the on-device models (org.key.ai's) and PDF analysis. */
function SettingsSearch({ host }: Props) {
  return <AppSettings host={host} initial="search" />;
}
/** The same page with AI providers turned off: everything stays, the on-device models included (the kernel's). */
function SettingsSearchAiOff({ host }: Props) {
  turnOff("org.key.ai");
  return <AppSettings host={host} initial="search" />;
}
/** Settings › Library access: an institution chosen, one browser connected, a proxy from Zotero. */
function SettingsAccess({ host, initial = "access" }: Props & { initial?: SettingsSection }) {
  return <AppSettings host={host} initial={initial} extra={{ access: { institution: { entityId: "https://idp.lse.example/idp", name: "London School of Economics", domain: "lse.example" }, browserRoute: true, pace: { default: [2, 3], publishers: { elsevier: [5, 7] } } } }} />;
}
/** Settings › Browser extension: the same browser, connected, and the floating button. */
function SettingsExtension(props: Props) {
  return <SettingsAccess {...props} initial="extension" />;
}
/** A browser tab whose page needs a sign-in: the bar offers the person's own browser. */
function WebSigninCapture() {
  const web = { host: "www.sciencedirect.example", url: "https://www.sciencedirect.example/science/article/pii/S0001", loading: false, canGoBack: true, canGoForward: false, signin: { capture: { state: "offer", site: "www.sciencedirect.example", browser: "Firefox" } } };
  return <div className="b1-specimen-web"><WebChrome cx={{ viewId: "specimen-web", web, rect: { left: 0, top: 0, width: 960, height: 720 }, task: noop, history: async () => null }} /></div>;
}
function AppSheet({ host }: Props) {
  const library = useLibrary();
  return <>{library && <library.AddSheet invoke={host.invoke} workspaceId={specimenWorkspace} collectionId="reading" collectionName="Reading" onClose={noop} onAdded={noop} onChanged={noop} onBlank={noop} />}<GlobalDrawerHost /></>;
}
/** Settings › This workspace › Reference managers: Zotero, then the EndNote library and .bib files it follows. */
/** Settings › This workspace › Export: the key pattern, then BibTeX files' automatic exports. */
function WorkspaceSettingsCitations({ host }: Props) {
  return <WorkspaceSettingsZotero host={host} initial="citations" />;
}
/** The same page with BibTeX files turned off: the automatic exports are gone, the keys stay. */
function WorkspaceSettingsCitationsOff({ host }: Props) {
  turnOff("org.key.bibtex");
  return <WorkspaceSettingsZotero host={host} initial="citations" />;
}
function WorkspaceSettingsZotero({ host, initial = "zotero" }: Props & { initial?: WorkspaceSettingsSection }) {
  const [section, setSection] = useState<WorkspaceSettingsSection>(initial);
  const [settings, setSettings] = useState<SettingsValue>({ ...specimenSettings, theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light" });
  return <><WorkspaceSettings section={section} onSection={setSection} workspaceId={specimenWorkspace} onWorkspace={noop} invoke={host.invoke} workspaces={[{ id: specimenWorkspace, name: "Research", root: "/fixture/Research" }] as never} settings={settings} info={specimenInfo} onSettings={patch => setSettings(previous => ({ ...previous, ...patch }))} onClose={noop} onWorkspacesChanged={noop} onRemoved={noop} /><GlobalDrawerHost /></>;
}
/** "Update metadata…" opened from a source's page: newer details per field, one edited by hand. */
function MetadataUpdate({ host }: Props) {
  useEffect(() => {
    // As a person does it: the page's More menu, then Update metadata….
    const timer = setInterval(() => {
      const item = [...document.querySelectorAll<HTMLButtonElement>(".kx-source-more button")].find(b => b.textContent === "Update metadata…");
      if (!item) return;
      clearInterval(timer);
      item.click();
    }, 50);
    return () => clearInterval(timer);
  }, []);
  const library = useLibrary();
  return <><div className="b1-specimen-source">{library && <library.SourcePage invoke={host.invoke} workspaceId={specimenWorkspace} sourceId={specimenSources[0].id} side={{ onClose: noop, onOpenPage: noop, onChanged: noop, onAgentFill: noop }} />}</div><GlobalDrawerHost /></>;
}
/** A retracted source's page: the notice at the top, with its link and Dismiss. */
function SourceRetracted({ host }: Props) {
  const library = useLibrary();
  return <div className="b1-specimen-source">{library && <library.SourcePage invoke={host.invoke} workspaceId={specimenWorkspace} sourceId={specimenRetractedId} side={{ onClose: noop, onOpenPage: noop, onChanged: noop, onAgentFill: noop }} />}</div>;
}
/** The same page while org.key.metadata is off: what was found stays (the notice, the fields),
 *  nothing that asks OpenAlex or Crossref is offered. */
function SourceMetadataOff({ host }: Props) {
  turnOff("org.key.metadata");
  return <SourceRetracted host={host} />;
}
function AppMenu({ host }: Props) {
  return <><LibraryList host={host} /><button className="b1-specimen-menu-trigger kx-button" onClick={event => {
    const box = event.currentTarget.getBoundingClientRect();
    showMenu({ x: box.left, y: box.bottom + 4, entries: itemMenuEntries([{ item: { kind: "source", id: specimenSources[0].id }, title: specimenSources[0].title! }]) });
  }}>Source actions</button><ItemLayer /></>;
}

export const actionSpecimenBuilders = {
  "library-list": LibraryList,
  "source-inspector": SourceInspector,
  "pdf-toolbar": PdfToolbar,
  "notes-editor": NotesEditor,
  canvas: Canvas,
  "app-settings": AppSettings,
  "app-sheet": AppSheet,
  "app-menu": AppMenu,
  "settings-plugins": SettingsPlugins,
  "settings-plugin": SettingsPlugin,
  "settings-services": SettingsServices,
  "settings-access": SettingsAccess,
  "settings-extension": SettingsExtension,
  "settings-reading": SettingsReading,
  "settings-privacy": SettingsPrivacy,
  "workspace-settings-sources": WorkspaceSettingsSources,
  "workspace-settings-export": WorkspaceSettingsExport,
  "web-signin-capture": WebSigninCapture,
  "app-sheet-endnote": AppSheet,
  "app-sheet-bib": AppSheet,
  "workspace-settings-zotero": WorkspaceSettingsZotero,
  "canvas-off": CanvasOff,
  "media-off": MediaOff,
  "workspace-settings-citations": WorkspaceSettingsCitations,
  "workspace-settings-citations-off": WorkspaceSettingsCitationsOff,
  "metadata-update": MetadataUpdate,
  "source-retracted": SourceRetracted,
  "source-metadata-off": SourceMetadataOff,
  "settings-ai": SettingsAi,
  "settings-web": SettingsWeb,
  "settings-search": SettingsSearch,
  "settings-search-ai-off": SettingsSearchAiOff,
  "note-page": NotePageView,
  "note-off": NotePageOff,
  "markdown-notes-off": MarkdownNotesOff,
  "settings-citations": SettingsCitations,
  "workspace-settings-cite-off": WorkspaceSettingsCiteOff,
  "document-off": DocumentOff,
} satisfies Record<keyof typeof cases, ComponentType<Props>>;
export type ActionSpecimenSurface = keyof typeof actionSpecimenBuilders;

export function installActionSpecimenHost(host: ActionSpecimenHost) {
  (window as unknown as { key: unknown }).key = host.key;
  setShellContext({ invoke: host.invoke, workspaceId: specimenWorkspace });
  // Tips are user preferences: keep transient first-use overlays out of the baseline.
  localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
  localStorage.setItem("key.page.details.open", "1");
}

export function ActionSpecimen({ surface, host }: Props & { surface: ActionSpecimenSurface }) {
  const Builder = actionSpecimenBuilders[surface];
  return <main className="key-shell key-ui-root b1-specimen" data-specimen={surface}><Builder host={host} /></main>;
}
