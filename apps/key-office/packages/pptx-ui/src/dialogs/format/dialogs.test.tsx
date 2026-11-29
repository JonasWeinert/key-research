// @vitest-environment jsdom
// Every Format dialog on a fake deck: it opens on its seed and OK sends DeckCraft's params.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { pptxRegistry } from "../../state/controller";
import "./index";
import "../../proofing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function () {};

const inspect = {
  shape: {
    descr: "A chart", decorative: false, click: { action: { kind: "url", url: "https://k.app" }, highlightClick: true }, hover: null, ph: { kind: "title" },
    text: { paragraphs: [{ props: { bullet: { kind: "char", char: "■" }, bulletSize: 0.8 } }] },
    kind: { type: "chart", title: "Sales", legend: "b", dataLabels: false, gridlines: true },
  },
};

function fake(log: unknown[], answers: Record<string, unknown> = {}) {
  const ed = {
    state: {
      doc: 1,
      selection: { shapes: [5], handles: [] },
      format: { shape: { id: 5, name: "Title 1", altText: "A chart", x: 10, y: 20, w: 100, h: 50, rotation: 0 } },
      view: { current: 1, surfaces: [{ kind: "master", master: 0 }, { kind: "layout", master: 0, layout: 0, name: "Title Slide" }] },
    },
    deck: { slides: [{ id: 10, title: "One", section: 0 }, { id: 11, title: "Two", section: 0 }], sections: [{ name: "Intro", start: 0, count: 2 }], current: 0 },
    chrome: { notes: true },
    client: {
      run: async (cmd: string, a: { id?: string; name?: string; params?: unknown }) => {
        log.push([cmd, a.id ?? a.name, a.params]);
        if (cmd === "query") return a.name! in answers ? answers[a.name!] : a.name === "shape.inspect" ? inspect : null;
        // Host commands outside the engine (`proof.*`) answer by their name.
        if (cmd.startsWith("proof.")) return cmd in answers ? answers[cmd] : { patch: {} };
        if (cmd === "cmd.run") return { value: null, patch: { selection: { shapes: [5] } } };
        return {};
      },
    },
    host: { notify: (m: string) => log.push(["notify", m]) },
    run: async (id: string, p: unknown) => void log.push(["run", id, p]),
    apply: () => {},
    goTo: async (i: number) => void log.push(["goTo", i]),
    setChrome: () => {},
    openDialog: (id: string, p: unknown) => void log.push(["open", id, p]),
    togglePane: (id: string) => void log.push(["pane", id]),
    registry: pptxRegistry,
  };
  return ed;
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
async function show(id: string, props: Record<string, unknown>, log: unknown[], answers?: Record<string, unknown>) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const C = pptxRegistry.dialogFor(id)!;
  expect(C, id).toBeTruthy();
  await act(async () => root!.render(<C editor={fake(log, answers) as never} props={props} close={() => log.push(["close"])} />));
  await act(async () => new Promise((r) => setTimeout(r, 10)));
}
async function click(text: string) {
  const el = [...document.body.querySelectorAll<HTMLElement>("button, [role=tab], label")].find((e) => e.textContent?.trim() === text || e.getAttribute("aria-label") === text || (e.tagName === "LABEL" && e.querySelector("span")?.firstChild?.textContent === text));
  if (!el) throw new Error(`no ${text}`);
  await act(async () => {
    (el.tagName === "LABEL" ? el.querySelector("input")! : el).click();
    await new Promise((r) => setTimeout(r, 10));
  });
}
const runs = (log: unknown[]) => log.filter((l) => (l as unknown[])[0] === "run");

it("opens every Format dialog", async () => {
  for (const id of ["sizePosition", "altText", "columns", "bullets", "replaceFonts", "accessibility", "renameSection", "renameShape", "renameLayout", "comment", "action", "masterLayout", "handoutPlaceholders", "notesPlaceholders", "pictureCompress", "chartElements", "mediaOptions"]) {
    await show(id, {}, []);
    expect(document.body.querySelector("[role=dialog]"), id).toBeTruthy();
    act(() => root?.unmount());
    document.body.innerHTML = "";
  }
});

it("Size and Position sends what changed", async () => {
  const log: unknown[] = [];
  await show("sizePosition", { kind: "dialog", id: "sizePosition", params: { x: 10, y: 20, w: 100, h: 50, rot: 0, scaleW: 100, scaleH: 100, lockAspect: false } }, log);
  await click("Lock aspect ratio");
  await click("OK");
  expect(runs(log)).toEqual([["run", "shape.sizePosition", { lockAspect: true }]]);
});

it("Alt Text marks as decorative", async () => {
  const log: unknown[] = [];
  await show("altText", {}, log);
  expect(document.body.querySelector("textarea")?.value).toBe("A chart");
  await click("Mark as decorative");
  await click("OK");
  expect(runs(log)).toEqual([["run", "shape.altText", { text: "", decorative: true }]]);
});

it("Bullets starts from the paragraph and numbers on the Numbered tab", async () => {
  const log: unknown[] = [];
  await show("bullets", { name: "bullets", tab: "numbered" }, log);
  await click("I. II. III.");
  await click("OK");
  expect(runs(log)).toEqual([["run", "format.numbering", { on: true, scheme: "romanUcPeriod", start: 1, size: 80 }]]);
});

it("Rename Section renames the current slide's section", async () => {
  const log: unknown[] = [];
  await show("renameSection", {}, log);
  const input = document.body.querySelector<HTMLInputElement>("input")!;
  expect(input.value).toBe("Intro");
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, "Opening");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Rename");
  expect(runs(log)).toEqual([["run", "section.rename", { index: 0, name: "Opening" }]]);
});

it("Action Settings keeps an unchanged tab out", async () => {
  const log: unknown[] = [];
  await show("action", {}, log);
  await click("Mouse Over");
  await click("Hyperlink to:");
  await click("OK");
  expect(log).toContainEqual(["run", "shape.action", { on: "hover", action: "next", highlight: true }]);
  expect(log.some((l) => JSON.stringify(l).includes('"on":"click"'))).toBe(false);
});

it("Master Layout reads the surface's placeholders and sends what changed", async () => {
  const log: unknown[] = [];
  await show("masterLayout", {}, log, { "document.inspect": { placeholders: ["title", "body", "dt", "ftr", "sldNum"] } });
  await click("Title");
  await click("OK");
  expect(runs(log)).toEqual([["run", "master.placeholders", { title: false }]]);
});

it("Spelling & Grammar walks the deck in the office kit's pane and changes the word", async () => {
  const log: unknown[] = [];
  const teh = { id: "10:5::0:4:7", kind: "spelling", word: "teh", message: "", lang: "en-US", slide: 0, slideId: 10, shape: 5, cell: null, notes: false, para: 0, start: 4, end: 7, suggestions: ["the", "ten"], before: "See ", after: " end" };
  const ed = fake(log, { "proof.list": [teh] });
  const { deckSpelling } = await import("./spelling-source");
  const source = deckSpelling(ed as never);
  const issue = await source.next(true);
  expect(issue).toMatchObject({ word: "teh", kind: "spelling", suggestions: ["the", "ten"], before: "See ", after: " end", where: "Slide 1" });
  // Shown selected where it is.
  expect(log).toContainEqual(["run", "text.edit", { id: 5, at: [0, 4] }]);
  expect(log).toContainEqual(["run", "text.select", { anchor: [0, 4], caret: [0, 7] }]);
  await source.change(issue!, "the", false);
  expect(log).toContainEqual(["proof.replace", "10:5::0:4:7", undefined]);
  // Ignore Once skips it; the check is then complete.
  await source.ignoreOnce(issue!);
  expect(await source.next(false)).toBeNull();
  expect(source.left?.()).toBe(0);
  // `review.spelling` (the ribbon, F7, the status bar) opens the shared pane.
  await pptxRegistry.uiCommand("review.spelling")!(ed as never, {});
  expect(log).toContainEqual(["pane", "proofing"]);
});

it("New Comment without text opens the dialog, with text goes to the engine", async () => {
  const log: unknown[] = [];
  const ed = fake(log);
  await pptxRegistry.uiCommand("comment.add")!(ed as never, {});
  expect(log).toContainEqual(["open", "comment", {}]);
  await pptxRegistry.uiCommand("comment.add")!(ed as never, { text: "Hi" });
  expect(log).toContainEqual(["cmd.run", "comment.add", { text: "Hi" }]);
});
