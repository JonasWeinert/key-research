// @vitest-environment jsdom
// The shared Font, Paragraph, Tabs and Language bodies: each binding's fields show or not, and OK
// hands the binding the form as the user left it.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { EditorRegistry, type DialogComponent, type EditorController } from "../../state/editor";
import { registerFontDialog, sampleStyle, type FontForm, type FontOptions } from "./font";
import { languageList, registerLanguageDialog, sameLanguage } from "./language";
import { emptyParaForm, registerParagraphDialog, type ParaForm } from "./paragraph";
import { registerTabsDialog, type TabsResult } from "./tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = function () {};

const editor = {
  state: { doc: 1, selection: {}, format: {} },
  client: { run: async () => ({}) },
  run: async () => undefined,
  apply: () => {},
  openDialog: () => {},
} as unknown as EditorController;

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function show(C: DialogComponent | undefined, props: Record<string, unknown> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const Comp = C!;
  await act(async () => root!.render(<Comp editor={editor} props={props} close={() => {}} />));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const labels = () => [...document.body.querySelectorAll("label, button, [role=tab]")].map((e) => e.textContent?.trim() ?? "");
async function click(text: string, input = false) {
  const el = [...document.body.querySelectorAll(input ? "label" : "button, [role=tab]")].find((e) => e.textContent?.trim() === text) as HTMLElement | undefined;
  if (!el) throw new Error(`no ${text}`);
  await act(async () => {
    (input ? (el.querySelector("input") as HTMLElement) : el).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const FONT: FontForm = { font: "Arial", fontEa: "", asian: false, size: 12, bold: false, italic: false, underline: "none", strike: false, doubleStrike: false, sup: false, sub: false, smallCaps: false, caps: false, hidden: false, color: "#000000", spacing: 0, kern: null, kernAt: 12, scale: 100, position: 0 };
const ALL: FontOptions = { underlines: [["none", "(none)"], ["single", "Single"]], eastAsian: true, doubleStrike: true, smallCaps: true, caps: true, hidden: true, scale: true, position: true, kerning: true, colorEmpty: "auto" };

describe("Font", () => {
  it("shows the fields the binding has and hands OK the form", async () => {
    const reg = new EditorRegistry();
    let got: FontForm | null = null;
    registerFontDialog(reg, "font", {
      options: { ...ALL, hidden: false, scale: false, position: false, kerning: false, colorEmpty: null, spacingPresets: [[0, "Normal"], [3, "Loose"]] },
      advancedLabel: "Character Spacing",
      fonts: async () => ["Arial"],
      load: async () => FONT,
      ok: async ({ form }) => void (got = form),
    });
    await show(reg.dialogFor("font"));
    expect(labels()).toContain("Double strikethrough");
    expect(labels()).not.toContain("Hidden");
    await click("Small caps", true);
    await click("Character Spacing");
    expect(document.body.textContent).not.toContain("Kerning");
    expect(document.body.textContent).toContain("Loose");
    await click("OK");
    expect(got).toMatchObject({ smallCaps: true, caps: false });
  });

  it("draws DeckCraft's underline names as Word's", () => {
    expect(sampleStyle({ ...FONT, underline: "dbl" })).toMatchObject({ textDecorationLine: "underline", textDecorationStyle: "double" });
    expect(sampleStyle({ ...FONT, underline: "heavy" }).textDecorationThickness).toBe("2px");
    expect(sampleStyle({ ...FONT, underline: "wavy" }).textDecorationStyle).toBe("wavy");
    expect(sampleStyle({ ...FONT, underline: "wave" }).textDecorationStyle).toBe("wavy");
  });
});

describe("Paragraph", () => {
  it("shows one page without tabs when the binding has one", async () => {
    const reg = new EditorRegistry();
    let got: ParaForm | null = null;
    registerParagraphDialog(reg, "paragraph", {
      options: { pages: [["indents", "Indents and Spacing"]], aligns: [["left", "Left"]], rules: [["single", "Single"]], direction: false, mirror: false, contextual: false, leftLabel: "Before text" },
      load: async () => emptyParaForm({ left: 36 }),
      apply: async ({ form }) => void (got = form),
      footer: () => <button type="button">Tabs…</button>,
    });
    await show(reg.dialogFor("paragraph"));
    expect(document.body.textContent).toContain("Before text");
    expect(labels()).not.toContain("Mirror indents");
    expect(labels()).not.toContain("Line and Page Breaks");
    expect(labels()).toContain("Tabs…");
    await click("OK");
    expect(got).toMatchObject({ left: 36 });
  });
});

describe("Tabs", () => {
  it("sets a stop with the binding's alignments and no leaders", async () => {
    const reg = new EditorRegistry();
    let got: TabsResult | null = null;
    registerTabsDialog(reg, "tabs", {
      options: { aligns: [["l", "Left"], ["ctr", "Center"]], leaders: null, maxStops: 32 },
      load: async () => ({ stops: [{ pos: 72, align: "l", leader: "none" }], defaultTab: 72 }),
      ok: (r) => void (got = r),
    });
    await show(reg.dialogFor("tabs"));
    expect(document.body.textContent).not.toContain("Leader");
    await click("Center", true);
    await click("Set");
    await click("OK");
    expect(got!.stops).toEqual([{ pos: 72, align: "ctr", leader: "none" }]);
    expect(got!.interval).toBe(72);
  });
});

describe("Language", () => {
  it("lists the selection's own language and chooses the whole with radio buttons", async () => {
    expect(languageList(["en-US", "de-DE"], "fr-FR").map((l) => l.key).sort()).toEqual(["de-DE", "en-US", "fr-FR"]);
    expect(languageList(["en-US"], "en").length).toBe(1);
    expect(sameLanguage("en", "en-GB")).toBe(true);
    const reg = new EditorRegistry();
    let got: unknown = null;
    registerLanguageDialog(reg, "language", {
      languages: ["en-US", "de-DE"],
      start: () => ({ lang: "de-DE", noProof: false, detect: false, whole: false, canSelect: true }),
      refine: async () => ({ noProof: true }),
      detect: false,
      scope: { kind: "radio", selected: "Selected text", whole: "Whole presentation" },
      titles: { selected: "Mark selected text as", whole: "Mark all text as" },
      ok: async ({ state }) => (got = state),
    });
    await show(reg.dialogFor("language"));
    expect(labels()).not.toContain("Detect language automatically");
    expect(labels()).not.toContain("Set As Default");
    await click("Whole presentation", true);
    expect(document.body.textContent).toContain("Mark all text as");
    await click("OK");
    expect(got).toMatchObject({ lang: "de-DE", noProof: true, whole: true });
  });
});
