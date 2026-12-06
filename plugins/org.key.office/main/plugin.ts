// org.key.office in the main process: the document engine (key-office-host, office-host.ts), the
// office actions (office-actions.ts), documents' files (document-files.ts) and slide shows
// (slide-show.ts) and documents' tabs (document-tabs.ts: the File menu's entries, the shell's tab
// actions for documents, Save and closing, the editors' IPC). It starts them with what the app lends it (`org.key.shell.documents`: tabs,
// windows, the library) and provides them as
// `org.key.office.main`, which main/shell-main.ts asks for at each use. Turned off, every open document
// is saved and closed, the engine ends and shows close; documents stay on disk and in the library,
// and their tabs keep their place until Office is on again.
import { registerCommentRecords } from "./comment-records";
import { dirname } from "node:path";
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { OFFICE_APP_SEAM, OFFICE_MAIN_SEAM, type OfficeAppServices, type OfficeMain } from "./api";
import type { DocumentFiles } from "./document-files";
import type { DocumentTabs } from "./document-tabs";
import type { ActionHosts } from "./office-actions";

/** Starts Office's main half over the app's services. Its modules load here, when it starts: the
 *  app's plugin list (main/app-plugins.ts) loads every main half, and Office's need Electron's
 *  windows, dialogs and IPC only once it runs. */
export async function startOffice(app: OfficeAppServices, extras: { addins?: ActionHosts["addins"] } = {}): Promise<OfficeMain> {
  const [{ DocumentFiles }, { OfficeActions }, { OfficeHost }, { SlideShows }, { DocumentTabs }] = await Promise.all([import("./document-files"), import("./office-actions"), import("./office-host"), import("./slide-show"), import("./document-tabs")]);
  let documents: DocumentFiles | undefined;
  let tabs: DocumentTabs | undefined;
  // A document was written to `path`: the tab showing it follows the file.
  const host = new OfficeHost(app.executable, (doc, path) => tabs?.saved(doc, path), {
    // Unsaved changes survive a crash of the engine or of Key (ui/DocumentPane offers them back).
    recoveryDir: app.recoveryDir,
    // One user dictionary for documents and decks (Add to Dictionary, File › Options › Proofing).
    userDictionary: app.userDictionary,
    beforeClose: (doc) => documents?.flush(doc) ?? Promise.resolve(),
    // Key's spelling engine and options, and the browser's answers for the words it wants.
    spellingEnv: () => app.spellingEnv(),
    onProof: (name, result) => app.onProof(name, result),
    onStart: () => app.onStart(),
    onOpened: (doc) => app.onOpened(doc),
  });
  const actions = new OfficeActions({
    office: (command, args) => host.invoke(command, args),
    library: (command, args, workspaceId) => app.library(command, args, workspaceId),
    addins: extras.addins,
    pick: app.citeFinder,
    openLink: app.openItemLink,
  });
  documents = new DocumentFiles({
    host,
    ...app.documents,
    changed: (view) => {
      const owner = app.tabs.ownerOf(view.id);
      if (owner) app.tabs.tabsChanged(owner);
    },
    moved: (view, path) => {
      if (view.content?.docId !== undefined) tabs?.saved(view.content.docId, path, true);
    },
    tell: (view, message) => {
      const owner = app.tabs.ownerOf(view.id);
      if (owner) app.tabs.emitTo(owner, message.event, { viewId: message.viewId, change: message.change });
    },
    viewOf: (doc) => app.tabs.views().find((v) => v.content?.section === "document" && v.content.docId === doc),
  });
  const shows = new SlideShows({
    ...app.shows,
    // A rehearsal's times become the slides' timings (one undo step), and the show uses them.
    keepTimings: async (doc, timings) => {
      if (!host.isOpen(doc)) return;
      const commands = [
        ...timings.filter((t) => Number.isSafeInteger(t.index) && t.index >= 0 && t.ms >= 0).map((t) => ({ id: "transition.timing", params: { index: t.index, after: Math.round(t.ms) } })),
        { id: "show.setup", params: { useTimings: true } },
      ];
      const { result } = await host.invoke("cmd.runSteps", { doc, label: "Rehearse Timings", commands });
      const patch = (result as { patch?: unknown })?.patch;
      if (patch) host.sendPatch(doc, patch);
    },
  });
  tabs = new DocumentTabs(app.tabs, host, actions, shows);
  tabs.documents = documents;
  return { host, actions, documents, shows, tabs };
}

/** Ends Office's main half: shows close, each open document is saved and closed, the engine
 *  ends (and is not started again by this instance). Saved, document tabs are no longer marked
 *  unsaved, so closing one while Office is off asks nothing (they show Turn on Office). */
export async function stopOffice(office: OfficeMain, app?: OfficeAppServices): Promise<void> {
  await office.shows.dispose().catch(() => undefined);
  await office.host.shutdown({ final: true }).catch(() => office.host.close());
  office.host.disconnectAll();
  for (const view of app?.tabs.views() ?? []) {
    if (view.content?.section !== "document" || !view.dirty) continue;
    view.dirty = false;
    const owner = app!.tabs.ownerOf(view.id);
    if (owner) app!.tabs.tabsChanged(owner);
  }
}

const plugin: MainPlugin = {
  id: "org.key.office",
  async activate(context: MainPluginContext) {
    const app = context.service<OfficeAppServices>(OFFICE_APP_SEAM);
    if (!app) throw new Error("The app lends Office no document services");
    // Key Cite for Word and LibreOffice: offered in sheets on the front window.
    const { OfficeAddins } = await import("./addins");
    const { bundledAddin } = await import("../../../integrations/installer/external-addin");
    const { app: electron } = await import("electron");
    const where = () => ({ packaged: electron.isPackaged, resources: process.resourcesPath, appPath: electron.getAppPath() });
    const addins = new OfficeAddins({
      bundle: (name) => (name === "word" ? bundledAddin("word-key-cite", "word-key-cite", where()) : bundledAddin("libreoffice-key-cite", "key-cite.oxt", where())),
      pluginsDir: dirname(context.directory),
      directory: context.directory,
      ask: async (prompt) => (await context.ask(undefined, prompt))?.response,
    });
    const office = await startOffice(app, { addins });
    // The File menu's entries, the shell's tab actions for documents, the tabs' Save and
    // closing, and the editors' IPC: all go with the plugin.
    office.tabs.register(context);
    // R21: PowerPoint comments' rich form, kept as the plugin's records.
    registerCommentRecords(context);
    context.provide(OFFICE_MAIN_SEAM, office);
    return { stop: () => stopOffice(office, app) };
  },
};
export default plugin;
