// @vitest-environment jsdom
// The Font, Paragraph, Tabs and Language bindings on a fake deck: they open on the engine's seed
// (asked for with `cmd.run`, the request taken out of the patch) and OK sends DeckCraft's params.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { pptxRegistry } from "../../state/controller";
import "./font";
import "./paragraph";
import "./tabs";
import "./language";
import "./text-input";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function () {};

function fake(log: unknown[]) {
  return {
    state: { doc: 1, selection: { kind: "text", shapes: [5], editing: { shape: 5, notes: false }, text: "Hi there", caret: { color: "#204060" } }, format: { lang: "fr-FR" } },
    client: {
      run: async (cmd: string, a: { id?: string; name?: string; params?: unknown }) => {
        log.push([cmd, a.id ?? a.name, a.params]);
        if (cmd === "cmd.run" && a.id === "format.fontDialog") return { value: null, patch: { uiRequests: [{ kind: "dialog", id: "font", params: { family: "Calibri", size: 18, bold: false, italic: false, underline: "none", strike: "none", baseline: "none", caps: "none", spacing: 0, color: { scheme: "tx1" } } }] } };
        if (cmd === "cmd.run" && a.id === "format.paragraphDialog") return { value: null, patch: { uiRequests: [{ kind: "dialog", id: "paragraph", params: { align: "left", indentLeft: 0, indentRight: 0, special: "none", specialBy: 0, spaceBefore: 0, spaceAfter: 0, lineKind: "multiple", lineValue: 1 } }] } };
        if (cmd === "cmd.run" && a.id === "format.tabs") return { value: null, patch: { uiRequests: [{ kind: "dialog", id: "tabs", params: { tabs: [{ pos: 72, align: "ctr" }], defaultTab: 72 } }] } };
        if (cmd === "query" && a.name === "shape.inspect") return { shape: { text: { paragraphs: [{ runs: [{ props: { noProof: true } }] }] } } };
        if (cmd === "query" && a.name === "font.used") return ["Calibri Light"];
        return {};
      },
    },
    run: async (id: string, p: unknown) => void log.push(["run", id, p]),
    apply: (p: unknown) => void log.push(["apply", p]),
    openDialog: (id: string, p: unknown) => void log.push(["open", id, p]),
    registry: pptxRegistry,
  };
}
async function show(id: string, props: Record<string, unknown>, log: unknown[]) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const C = pptxRegistry.dialogFor(id)!;
  await act(async () => root.render(<C editor={fake(log) as never} props={props} close={() => log.push(["close"])} />));
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  return root;
}
async function click(text: string, input = false) {
  const el = [...document.body.querySelectorAll(input ? "label" : "button, [role=tab]")].find((e) => e.textContent?.trim() === text) as HTMLElement;
  if (!el) throw new Error(text);
  await act(async () => { (input ? el.querySelector("input")! : el).click(); await new Promise((r) => setTimeout(r, 10)); });
}

it("Font opens on the engine's seed and sends what changed", async () => {
  const log: unknown[] = [];
  expect(pptxRegistry.inputDialogList().some((m) => m("format.fontDialog", {}) === "font")).toBe(true);
  const r = await show("font", { command: "format.fontDialog" }, log);
  await click("All caps", true);
  await click("Character Spacing");
  expect(document.body.textContent).toContain("Very Loose");
  await click("OK");
  expect(log).toContainEqual(["apply", { uiRequests: [] }]);
  expect(log).toContainEqual(["run", "format.fontDialog", { caps: "all" }]);
  act(() => r.unmount()); document.body.innerHTML = "";
});
it("Paragraph opens Tabs over it; Tabs and Language send DeckCraft's params", async () => {
  const log: unknown[] = [];
  let r = await show("paragraph", { kind: "dialog", id: "paragraph", params: { align: "center", indentLeft: 36, special: "first", specialBy: 18, lineKind: "exactly", lineValue: 20 } }, log);
  expect(document.body.textContent).toContain("Before text");
  await click("Tabs…");
  await click("OK");
  act(() => r.unmount()); document.body.innerHTML = "";
  r = await show("tabs", {}, log);
  await click("Clear All");
  await click("OK");
  act(() => r.unmount()); document.body.innerHTML = "";
  r = await show("language", { command: "format.language" }, log);
  expect(document.body.textContent).toContain("Whole presentation");
  await click("OK");
  act(() => r.unmount()); document.body.innerHTML = "";
  expect(log).toContainEqual(["open", "tabs", {}]);
  expect(log).not.toContainEqual(expect.arrayContaining(["run", "format.paragraphDialog"]));
  expect(log).toContainEqual(["run", "format.tabs", { set: [] }]);
  expect(log).toContainEqual(["cmd.run", "format.language", { lang: "fr-FR", noProof: true }]);
});
