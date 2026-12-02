// What a right click on a slide in the rail or the sorter offers (PowerPoint's slide context
// menu), and moving slides by drag.
import type { MenuItem } from "@key/office-kit/ribbon/model";
import type { PptxController } from "../state/controller";

const sep: MenuItem = { kind: "separator" };

export function slideMenu(editor: PptxController): MenuItem[] {
  const d = editor.deck;
  const indices = editor.selectedIndices();
  const many = indices.length > 1;
  const hidden = indices.every((i) => d.slides[i]?.hidden);
  return [
    { cmd: "edit.cut", label: "Cut", icon: "cut" },
    { cmd: "edit.copy", label: "Copy", icon: "copy" },
    { cmd: "edit.paste", label: "Paste", icon: "paste" },
    sep,
    { cmd: "slide.new", label: "New Slide", icon: "newSlide" },
    { cmd: "slide.duplicate", label: many ? "Duplicate Slides" : "Duplicate Slide", icon: "duplicateSlide" },
    { cmd: "slide.delete", label: many ? "Delete Slides" : "Delete Slide", icon: "deleteSlide" },
    sep,
    { cmd: "section.add", label: "Add Section", icon: "section", params: { at: d.current } },
    sep,
    { cmd: "slide.reset", label: "Reset Slide", icon: "resetSlide" },
    { cmd: "design.background", label: "Format Background…", icon: "formatBackground", params: {} },
    sep,
    { cmd: "slide.hide", label: hidden ? "Show Slide" : "Hide Slide", icon: "hideSlide", checked: () => hidden },
  ];
}

/** What a right click on a section's header offers (PowerPoint's section menu). */
export function sectionMenu(editor: PptxController, index: number): MenuItem[] {
  const count = editor.deck.sections.length;
  return [
    { cmd: "ui.dialog", label: "Rename Section…", params: { name: "renameSection", index }, about: "section.rename", icon: "editing" },
    { cmd: "section.remove", label: "Remove Section", params: { index } },
    { cmd: "section.remove", label: "Remove Section & Slides", params: { index, slides: true }, icon: "deleteSlide" },
    { cmd: "section.removeAll", label: "Remove All Sections" },
    sep,
    { cmd: "section.move", label: "Move Section Up", params: { index, to: index - 1 }, icon: "moveUp", enabled: () => index > 0 },
    { cmd: "section.move", label: "Move Section Down", params: { index, to: index + 1 }, icon: "moveDown", enabled: () => index < count - 1 },
  ];
}

/** The section whose header starts at slide `start` (the last of several empty ones there, as drawn). */
export function sectionAt(sections: { start: number }[], start: number): number {
  return sections.findLastIndex((s) => s.start === start);
}

/** Moves the selected slides (or `from`) so they start at `to` (an index in the deck as it is). */
export async function moveSlides(editor: PptxController, to: number): Promise<void> {
  const d = editor.deck;
  const moving = editor.selectedIndices();
  // The engine counts `to` without the moved slides.
  const target = to - moving.filter((i) => i < to).length;
  if (moving.length === 1 && (target === moving[0] || to === moving[0] || to === moving[0] + 1)) return;
  const ids = moving.map((i) => d.slides[i]?.id).filter((id): id is number => id !== undefined && id >= 0);
  const params = moving.length > 1 && ids.length === moving.length ? { ids, to: target } : { from: moving[0], to: target };
  const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "slide.move", params });
  editor.apply(patch);
  await editor.goTo(target);
  if (moving.length > 1) await editor.goTo(target + moving.length - 1, { select: "range" });
}
