// Turning org.key.pdf off and on in the main process (docs/architecture/plugin-packages.md,
// "Disabling"): its main half makes Find PDF's pages over what the app lends it
// (`org.key.shell.findPdf`) and provides them as `org.key.pdf.findPages`; turned off, the seam
// goes and the kept pages wait on disk; turned on, a new one reads them again. Without the app's
// services it does not start. It also watches the files open readers show
// (`org.key.pdf.readerFiles`); turned off, that seam goes and nothing is watched.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ app: { getPath: () => "/tmp", on: () => undefined }, session: { fromPartition: () => ({}) } }));
// The app's files ask for the app's electron by its path (this folder has no node_modules).
vi.mock("electron", () => electron);
vi.mock("../../../apps/key-office/node_modules/electron/index.js", () => electron);
const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
const { default: pdf } = await import("../main/plugin");
const { FIND_PDF_APP_SEAM, FIND_PDF_PAGES_SEAM, READER_FILES_SEAM } = await import("../main/api");
type FindPdfAppServices = import("../main/api").FindPdfAppServices;
type FindPdfPagesService = import("../main/api").FindPdfPagesService;
type ReaderFileWatch = import("../main/reader-file-watch").ReaderFileWatch;

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
const context = () => ({}) as never;

it("provides Find PDF's pages while on; off, the seam goes and the kept page waits for it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "key-find-pdf-pages-"));
  dirs.push(directory);
  const changed = vi.fn();
  const app: FindPdfAppServices = { directory, invoke: (async () => null) as never, changed };
  const plugins = new MainPlugins([pdf]);
  plugins.provideHost(FIND_PDF_APP_SEAM, app);
  await plugins.activate(context);
  const pages = plugins.service<FindPdfPagesService>(FIND_PDF_PAGES_SEAM);
  expect(pages).toBeDefined();
  const pdfFor = { workspaceId: "w1", sourceId: "s1", title: "An article" };
  await pages!.keep(pdfFor, { html: "<html></html>", meta: { title: "Landing", url: "https://journal.example/a", authors: [] }, capturedAt: "2026-12-03T00:00:00Z" }, { abstractOnly: true, fullText: false });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(await pages!.kept("w1", "s1")).toMatchObject({ title: "Landing", abstractOnly: true });

  await plugins.stateChanged({ id: "org.key.pdf", state: "disabled" });
  expect(plugins.service(FIND_PDF_PAGES_SEAM)).toBeUndefined();
  expect(plugins.isActive("org.key.pdf")).toBe(false);
  // The app's own seam stays for the next start.
  expect(plugins.service(FIND_PDF_APP_SEAM)).toBe(app);

  await plugins.stateChanged({ id: "org.key.pdf", state: "enabled" });
  const again = plugins.service<FindPdfPagesService>(FIND_PDF_PAGES_SEAM);
  expect(again).toBeDefined();
  expect(again).not.toBe(pages);
  expect(await again!.kept("w1", "s1")).toMatchObject({ title: "Landing" });
  await plugins.stop();
});

it("watches open readers' files while on; off, the seam goes and the watches end", async () => {
  const directory = await mkdtemp(join(tmpdir(), "key-reader-files-"));
  dirs.push(directory);
  const path = join(directory, "paper.pdf");
  await writeFile(path, "pdf");
  const plugins = new MainPlugins([pdf]);
  plugins.provideHost(FIND_PDF_APP_SEAM, { directory, invoke: (async () => null) as never, changed: () => {} });
  await plugins.activate(context);
  const files = plugins.service<ReaderFileWatch>(READER_FILES_SEAM);
  expect(files).toBeDefined();
  files!.watch("reader", path, () => {});
  expect(files!.watching("reader")).toBe(path);

  await plugins.stateChanged({ id: "org.key.pdf", state: "disabled" });
  expect(plugins.service(READER_FILES_SEAM)).toBeUndefined();
  expect(files!.watching("reader")).toBeUndefined();
  await plugins.stop();
});

it("does not start without the app's browser services", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const plugins = new MainPlugins([pdf]);
  await plugins.activate(context);
  expect(plugins.isActive("org.key.pdf")).toBe(false);
  expect(plugins.service(FIND_PDF_PAGES_SEAM)).toBeUndefined();
  expect(plugins.service(READER_FILES_SEAM)).toBeUndefined();
  expect(warn).toHaveBeenCalledWith("org.key.pdf could not start:", expect.any(Error));
  warn.mockRestore();
});
