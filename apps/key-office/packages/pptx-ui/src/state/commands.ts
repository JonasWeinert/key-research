// The presentation editor's own `ui.*` commands and the views DeckCraft leaves to its front end
// (egui's app/commands.rs): Normal / Slide Sorter / Reading View, the notes pane, zoom and Fit
// to Window, ruler and gridlines, moving between slides, and slide commands that show the slide
// they made.
import { canvasOf } from "@key/office-kit/canvas/DocumentView";
import { clampZoom } from "@key/office-kit/canvas/geometry";
import type { EditorController } from "@key/office-kit/state/editor";
import { registerUiCommand, type DeckMode, type PptxController } from "./controller";

const deck = (editor: EditorController) => editor as PptxController;
const value = <T,>(params: unknown, key = "value"): T | undefined => (params as Record<string, T> | undefined)?.[key];

function setMode(editor: EditorController, mode: DeckMode) {
  const d = deck(editor);
  d.setChrome({ mode });
  d.setView({ ...d.state.view, mode });
  if (mode === "normal") requestAnimationFrame(() => d.focus());
}
registerUiCommand("view.normal", (e) => setMode(e, "normal"));
registerUiCommand("view.slideSorter", (e) => setMode(e, deck(e).chrome.mode === "sorter" ? "normal" : "sorter"));
registerUiCommand("view.readingView", (e) => setMode(e, deck(e).chrome.mode === "reading" ? "normal" : "reading"));
registerUiCommand("view.notesPane", (e, p) => {
  const d = deck(e);
  d.setChrome({ notes: value<boolean>(p) ?? !d.chrome.notes, mode: d.chrome.mode === "sorter" ? "normal" : d.chrome.mode });
});
registerUiCommand("view.ruler", (e, p) => {
  const d = deck(e);
  const on = value<boolean>(p) ?? !d.state.view.rulers;
  d.setView({ ...d.state.view, rulers: on });
  try {
    localStorage.setItem("key-pptx.rulers", JSON.stringify(on));
  } catch {
    /* per-viewer */
  }
});
registerUiCommand("view.gridlines", (e, p) => {
  const d = deck(e);
  const on = value<boolean>(p) ?? !d.state.view.gridlines;
  d.setView({ ...d.state.view, gridlines: on });
  try {
    localStorage.setItem("key-pptx.gridlines", JSON.stringify(on));
  } catch {
    /* per-viewer */
  }
});

// View › Guides: the deck's drawing guides are shown; Add Guide shows them too.
registerUiCommand("view.guides", async (e, p) => {
  const d = deck(e);
  const on = value<boolean>(p) ?? !d.chrome.guides;
  // A deck without guides gets PowerPoint's two centre ones (DeckCraft's View › Guides).
  if (on && !(d.deck.deckView?.guides ?? []).length) {
    const { patch } = await d.client.run("cmd.run", { doc: d.state.doc, id: "guide.add", params: { defaults: true } });
    d.apply(patch);
  }
  d.setChrome({ guides: on });
});
registerUiCommand("guide.add", async (e, p) => {
  const d = deck(e);
  const { patch } = await d.client.run("cmd.run", { doc: d.state.doc, id: "guide.add", params: p ?? ((d.deck.deckView?.guides ?? []).length ? { vertical: true } : { defaults: true }) });
  d.apply(patch);
  if (!d.chrome.guides) d.setChrome({ guides: true });
});

// Drawing tools (the host's `tool.select`): Shapes, Text Box and Freeform draw where the user drags,
// as PowerPoint does; with a box or points given they insert at once.
const toolOf = (e: EditorController, tool: string, preset?: string, sticky?: boolean) =>
  e.client.run("cmd.run", { doc: e.state.doc, id: "tool.select", params: { tool, preset, sticky } }).then((r) => {
    e.apply(r.patch);
    e.focus();
  });
const direct = (e: EditorController, id: string, params: unknown) => e.client.run("cmd.run", { doc: e.state.doc, id, params }).then((r) => e.apply(r.patch));
registerUiCommand("insert.textBox", (e, p) => (value(p, "rect") || value(p, "text") ? direct(e, "insert.textBox", p) : toolOf(e, "textBox")));
registerUiCommand("shape.insert", (e, p) => {
  const q = (p ?? {}) as { preset?: string; rect?: unknown; sticky?: boolean };
  return q.rect ? direct(e, "shape.insert", p) : toolOf(e, "shape", q.preset ?? "rect", q.sticky);
});
registerUiCommand("shape.freeform", (e, p) => {
  const q = (p ?? {}) as { points?: unknown[]; tool?: string };
  return q.points && q.points.length >= 2 ? direct(e, "shape.freeform", p) : toolOf(e, q.tool ?? "freeform");
});
registerUiCommand("ui.tool", (e, p) => {
  const q = (p ?? {}) as { tool?: string; preset?: string; sticky?: boolean };
  return toolOf(e, q.tool ?? "select", q.preset, q.sticky);
});

// Zoom is the window's: the engine keeps none.
registerUiCommand("view.zoom", (e, p) => {
  const pct = Number(value<number>(p) ?? 100);
  const d = deck(e);
  if (d.chrome.mode === "sorter") return d.setChrome({ sorterSize: Math.round(Math.max(96, Math.min(480, 2 * pct))) });
  const extra = { ...(d.state.view.extra ?? {}) };
  delete extra.fit;
  d.setView({ ...d.state.view, zoom: clampZoom(pct / 100), extra });
});
registerUiCommand("view.zoomIn", (e) => void e.run("view.zoom", { value: Math.round(shown(e) * 100) + 10 }));
registerUiCommand("view.zoomOut", (e) => void e.run("view.zoom", { value: Math.round(shown(e) * 100) - 10 }));
registerUiCommand("view.zoom100", (e) => void e.run("view.zoom", { value: 100 }));
registerUiCommand("view.fit", (e) => {
  const d = deck(e);
  const extra = { ...(d.state.view.extra ?? {}) };
  delete extra.fit;
  d.setView({ ...d.state.view, extra });
  canvasOf(e)?.fitAgain();
});
const shown = (e: EditorController) => e.viewport?.shownZoom?.() ?? e.state.view.zoom;

// Moving between slides (the rail and sorter have their own keys; these are for menus and agents).
registerUiCommand("ui.slide.go", (e, p) => void deck(e).goTo(Number(value<number>(p, "index") ?? 0)));
registerUiCommand("ui.slide.next", (e) => void deck(e).goTo(deck(e).deck.current + 1));
registerUiCommand("ui.slide.previous", (e) => void deck(e).goTo(deck(e).deck.current - 1));

// Slide commands show the slide they made, as PowerPoint does.
registerUiCommand("slide.new", (e, p) => deck(e).runSlides("slide.new", p ?? {}, (c) => c + 1));
registerUiCommand("slide.duplicate", (e, p) => {
  const d = deck(e);
  return d.runSlides("slide.duplicate", p ?? { index: d.deck.current }, (c) => c + 1);
});
registerUiCommand("slide.delete", (e, p) => {
  const d = deck(e);
  const indices = d.selectedIndices();
  const params = p ?? (indices.length > 1 ? { ids: indices.map((i) => d.deck.slides[i]?.id).filter((id) => id !== undefined && id >= 0) } : { index: d.deck.current });
  return d.runSlides("slide.delete", params, (c, n) => Math.min(c, n - 1));
});
registerUiCommand("slide.hide", (e, p) => {
  const d = deck(e);
  if (p) return void d.client.run("cmd.run", { doc: d.state.doc, id: "slide.hide", params: p }).then((r) => d.apply(r.patch));
  return (async () => {
    const indices = d.selectedIndices();
    const hide = !indices.every((i) => d.deck.slides[i]?.hidden);
    for (const index of indices) {
      const r = await d.client.run("cmd.run", { doc: d.state.doc, id: "slide.hide", params: { index, hidden: hide } });
      d.apply(r.patch);
    }
  })();
});

// Files are the host app's (Key: no File tab); without one, a File page is a notice.
registerUiCommand("ui.backstage", (e, p) => {
  const page = (p as { page?: string } | undefined)?.page ?? "home";
  if (e.host.file?.({ page, params: (p as Record<string, unknown>) ?? {} })) return;
  e.host.notify?.("Files are managed by the app this presentation is open in.", "info");
});

// Rehearse Timings: the show from the start, timing each slide (the host's show window keeps them).
registerUiCommand("ui.show.rehearse", (e) => {
  if (e.host.present) return e.host.present({ doc: e.state.doc, from: 0, rehearse: true });
  e.host.notify?.("Rehearsing needs the app's slide show.", "info");
});
