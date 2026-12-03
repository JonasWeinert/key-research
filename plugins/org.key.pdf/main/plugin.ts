// org.key.pdf in the main process: Find PDF's pages (find-pdf-pages.ts), what a publisher's page
// offers when Find PDF lands there instead of on a PDF and the page's snapshot kept for the
// attempt. It makes them over what the app lends it (`org.key.shell.findPdf`: the scratch folder,
// the workspace hosts, the banners) and provides them as `org.key.pdf.findPages`, which
// main/shell-main.ts asks for at each use. Turned off, the seam goes: a tab on a publisher's page reads
// nothing in it and keeps no snapshot, and the kept pages wait on disk until PDF is on again.
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { FIND_PDF_APP_SEAM, FIND_PDF_PAGES_SEAM, type FindPdfAppServices, type FindPdfPagesService } from "./api";

const plugin: MainPlugin = {
  id: "org.key.pdf",
  async activate(context: MainPluginContext) {
    const app = context.service<FindPdfAppServices>(FIND_PDF_APP_SEAM);
    if (!app) throw new Error("The app lends PDF no browser services");
    const { FindPdfPages } = await import("./find-pdf-pages");
    const pages = new FindPdfPages(app.directory, app.invoke, () => app.changed());
    context.provide(FIND_PDF_PAGES_SEAM, pages satisfies FindPdfPagesService);
    return { async stop() {} };
  },
};
export default plugin;
