// Printing a document, Key's way (File › Print… in the menu and the tab's menu, and the
// editor's own Print button and shortcut): the engine writes the pages as a PDF
// (`file.printPdf`, only the pages asked for when a range is given, with Print Markup as the
// document has it), Chromium's PDF viewer loads it in a hidden window, and the system's print
// panel prints it: printer, copies, its own page range, paper, layout and two-sided printing.
// In test mode nothing reaches a printer: the job is printed to a PDF in the run's folder and
// listed in `__keyTest.printed` (main/test-mode.ts).
import { BrowserWindow } from "electron";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { recordPrint, testMode } from "./test-mode";

/** The PDF viewer has laid the document out (its `pdf-viewer` element's load state). */
async function viewerReady(window: BrowserWindow, timeoutMs = 30_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (window.isDestroyed()) throw Error("The print window closed");
    for (const frame of window.webContents.mainFrame.framesInSubtree) {
      if (!frame.url.startsWith("chrome-extension://")) continue;
      const state = await frame.executeJavaScript("document.querySelector('pdf-viewer')?.loadState_ ?? null").catch(() => null);
      if (state === "success") return;
      if (state === "failed") throw Error("The pages could not be read for printing");
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error("The pages took too long to prepare for printing");
}

/** Prints the PDF at `pdf` through the system's print panel; false when the person cancelled. */
export async function printPdf(pdf: string, title: string, info: { pages?: number } = {}): Promise<boolean> {
  const window = new BrowserWindow({
    show: false,
    title,
    webPreferences: { plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  });
  try {
    await window.loadFile(pdf).catch(() => undefined);
    await viewerReady(window);
    if (testMode) {
      const output = join(process.env.KEY_TEST_RUN_DIR ?? join(pdf, ".."), `printed-${Date.now()}.pdf`);
      await writeFile(output, await window.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }));
      recordPrint({ title, output, pages: info.pages });
      return true;
    }
    return await new Promise<boolean>((resolve, reject) =>
      window.webContents.print({ silent: false, printBackground: true }, (ok, reason) =>
        ok || /cancel/i.test(reason ?? "") ? resolve(ok) : reject(Error(reason || "The document could not be printed")),
      ),
    );
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
}
