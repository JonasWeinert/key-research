// org.key.office in the main process: the document engine (key-office-host, office-host.ts), the
// office actions (office-actions.ts), documents' files (document-files.ts) and slide shows
// (slide-show.ts). It starts them with what the app lends it (`org.key.shell.documents`: tabs,
// windows, the library) and provides them as
// `org.key.office.main`, which main/index.ts asks for at each use. Turned off, every open document
// is saved and closed, the engine ends and shows close; documents stay on disk and in the library,
// and their tabs keep their place until Office is on again.
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { OFFICE_APP_SEAM, OFFICE_MAIN_SEAM, type OfficeAppServices, type OfficeMain } from "./api";
import type { DocumentFiles } from "./document-files";

/** Starts Office's main half over the app's services. Its modules load here, when it starts: the
 *  app's plugin list (main/app-plugins.ts) loads every main half, and Office's need Electron's
 *  windows, dialogs and IPC only once it runs. */
export async function startOffice(app: OfficeAppServices): Promise<OfficeMain> {
  const [{ DocumentFiles }, { OfficeActions }, { OfficeHost }, { SlideShows }] = await Promise.all([import("./document-files"), import("./office-actions"), import("./office-host"), import("./slide-show")]);
  let documents: DocumentFiles | undefined;
  const host = new OfficeHost(app.executable, (doc, path) => app.saved(doc, path), {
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
  });
  documents = new DocumentFiles({ host, ...app.documents });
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
  return { host, actions, documents, shows };
}

/** Ends Office's main half: shows close, each open document is saved and closed, the engine
 *  ends (and is not started again by this instance). */
export async function stopOffice(office: OfficeMain): Promise<void> {
  await office.shows.dispose().catch(() => undefined);
  await office.host.shutdown({ final: true }).catch(() => office.host.close());
  office.host.disconnectAll();
}

const plugin: MainPlugin = {
  id: "org.key.office",
  async activate(context: MainPluginContext) {
    const app = context.service<OfficeAppServices>(OFFICE_APP_SEAM);
    if (!app) throw new Error("The app lends Office no document services");
    const office = await startOffice(app);
    context.provide(OFFICE_MAIN_SEAM, office);
    return { stop: () => stopOffice(office) };
  },
};
export default plugin;
