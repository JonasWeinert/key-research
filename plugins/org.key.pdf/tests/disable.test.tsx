// @vitest-environment jsdom
// Turning org.key.pdf off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: its seams (`org.key.pdf.find`, `org.key.pdf.reading`) go at once, so every Find PDF
// button and the bulk run's progress hide, a PDF tab shows "PDF is turned off" with Open with
// PDF in place of the reader (which turns PDF back on), and the rest keeps working (the
// library's own seams). Turning it on brings all of it back without a reload. The kernel's and
// the host's halves are tested in crates/key-pdf/tests/lifecycle.rs and tests/host.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { useFindPdfRun, usePdfFinder } from "../../../apps/key-office/apps/key/src/renderer/pdf-finder";
import type { PdfFinder, PdfReading } from "../ui/api";

// The reader itself needs the engine; here it is a stand-in that says it was drawn.
vi.mock("../ui/PdfReader", () => ({ default: () => <div data-reader="on" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async () => ({ ok: true, result: null })),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const PDF = "org.key.pdf";
const finder = () => seam<PdfFinder>("org.key.pdf.find");
const reading = () => seam<PdfReading>("org.key.pdf.reading");

async function draw(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: async () => (await act(async () => root.unmount()), host.remove()) };
}

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.pdf/ui/index.tsx"))).toBe(true);
  expect(Object.keys(pluginModules).some((file) => file.endsWith("renderer/plugins/pdf.tsx"))).toBe(false);
  expect(finder()).toMatchObject({ findPdfs: expect.any(Function), findPdf: expect.any(Function), FindPdfResultsList: expect.any(Function) });
  expect(reading()).toMatchObject({ ReadingMode: expect.anything(), FindPdfBanner: expect.any(Function), PdfReader: expect.anything() });
});

it("hides its seams while it is off, leaves the library's, and brings them back", async () => {
  const library = seam("org.key.library.works");
  await kernelPlugins.setEnabled({ pluginId: PDF, enabled: false });
  expect(isPluginEnabled(PDF)).toBe(false);
  expect(finder()).toBeUndefined();
  expect(reading()).toBeUndefined();
  expect(seam("org.key.library.works")).toBe(library);
  await kernelPlugins.setEnabled({ pluginId: PDF, enabled: true });
  expect(finder()).toBeDefined();
  expect(reading()).toBeDefined();
});

it("hides Find PDF while PDF is off, as the library's pages draw it", async () => {
  // As the source page, the selection panels and the Inbox draw the button and the run.
  function Consumer() {
    const finder = usePdfFinder();
    const run = useFindPdfRun();
    return finder ? <button data-run={run ? "busy" : "idle"}>Find PDF</button> : <span data-find="none" />;
  }
  const { host, done } = await draw(<Consumer />);
  expect(host.querySelector("button")?.textContent).toBe("Find PDF");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: PDF, enabled: false }); });
  expect(host.querySelector("button")).toBeNull();
  expect(host.querySelector("[data-find]")).not.toBeNull();
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: PDF, enabled: true }); });
  expect(host.querySelector("button")?.textContent).toBe("Find PDF");
  await done();
});

it("shows Open with PDF in a PDF tab while off, which turns PDF on and brings the reader back", async () => {
  const { PdfWindow } = await import("../ui/PdfWindow");
  const { host, done } = await draw(<PdfWindow />);
  expect(host.querySelector("[data-reader]")).not.toBeNull();
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: PDF, enabled: false }); });
  expect(host.querySelector("[data-reader]")).toBeNull();
  expect(host.querySelector(`[data-plugin-off="${PDF}"]`)?.textContent).toContain("PDF is turned off");
  const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Open with PDF");
  expect(open).toBeDefined();
  await act(async () => open!.click());
  await act(async () => { await Promise.resolve(); });
  expect(isPluginEnabled(PDF)).toBe(true);
  expect(host.querySelector("[data-reader]")).not.toBeNull();
  await done();
});
