// Drawn above the document: the mini toolbar (after a mouse selection, and above a context menu;
// with a row of the host's entries for the selected text, `HostIntegration.useSelectionMenu`)
// and the context menus the canvas asks for (`snapshot.contextMenu`): spelling suggestions,
// clipboard, synonyms, font/paragraph, links, citations, fields, tables of contents, pictures,
// objects and tables (crates/ui-egui/src/canvas/context_menu.rs, mini_toolbar.rs).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { useEditor, useEditorState, type EditorController, type EditorSnapshot } from "../state/editor";
import { ColorButton, CommandButton, FontBox, MenuButton, SizeBox, SplitButton } from "@key/office-kit/ribbon/controls";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { dialog, item, sep, sub, type MenuItem } from "@key/office-kit/ribbon/model";
import { bulletsMenu, fmt, fontColor, highlight, numberingMenu } from "./tabs/home";
import { activeContexts } from "./tabs";
import { wrapMenu } from "./tabs/page";
import { ask, runCommand } from "@key/office-kit/ribbon/util";
import { proofMenuItems } from "@key/office-kit/proofing";
import { docxProofActions } from "../proofing";
import { Icon, glyphOf } from "@key/office-kit/icons";
import type { SelectionMenuEntry } from "@key/office-kit/host/integration";

// ── mini toolbar ─────────────────────────────────────────────────────
const noEntries = (): readonly SelectionMenuEntry[] => [];

/** The host's entries for the selected text (Key's `text/selection` menu), a row of their own
 *  under the formatting rows; none without a host hook or a selection. */
function HostRow({ editor, onDone }: { editor: EditorController; onDone: () => void }) {
  const text = useEditorState((s) => (s.selection.collapsed ? null : s.selection.text?.trim() ? s.selection.text : null));
  // The host is fixed for the editor's life, so the hook is the same on every render.
  const useEntries = editor.host.useSelectionMenu ?? noEntries;
  const entries = useEntries(text).filter((e) => !e.disabled);
  if (!entries.length) return null;
  return (
    <div className="kr-row" role="group" aria-label="Selection">
      {entries.map((e, i) => (
        <button
          key={`${i}:${e.label}`}
          type="button"
          className="kr-btn is-small"
          data-kt={e.label}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            e.run();
            onDone();
          }}
        >
          {e.icon && glyphOf(e.icon) ? <Icon name={e.icon} size={16} /> : null}
          <span className="kr-btn-label">{e.label}</span>
        </button>
      ))}
    </div>
  );
}

function MiniBar({ editor, onDone }: { editor: EditorController; onDone: () => void }) {
  return (
    <div className="kr-mini-rows">
      <div className="kr-row">
        <FontBox width={120} />
        <SizeBox width={46} />
        <CommandButton c={{ type: "button", cmd: "format.growFont", size: "icon" }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "format.shrinkFont", size: "icon" }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "edit.formatPainter", size: "icon", params: {}, doubleParams: { sticky: true }, checked: (s) => !!s.commands["edit.formatPainter"]?.checked }} compact={false} />
        <MenuButton c={{ type: "menu", label: "Styles", icon: "styles", size: "icon", menu: [{ kind: "gallery", gallery: "styles" }], wide: true }} compact={false} />
      </div>
      <div className="kr-row">
        <CommandButton c={{ type: "button", cmd: "format.bold", size: "icon", toggle: true, checked: fmt("format.bold", "bold") }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "format.italic", size: "icon", toggle: true, checked: fmt("format.italic", "italic") }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "format.underline", size: "icon", toggle: true, checked: (s) => !!s.format.underline && s.format.underline !== "none" }} compact={false} />
        <ColorButton c={highlight} compact={false} />
        <ColorButton c={fontColor} compact={false} />
        <SplitButton c={{ type: "split", cmd: "para.bullets", params: {}, menu: bulletsMenu, checked: (s) => s.format.list?.kind === "bullet" }} compact={false} />
        <SplitButton c={{ type: "split", cmd: "para.numbering", params: {}, menu: numberingMenu, checked: (s) => s.format.list?.kind === "number" }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "review.newComment", size: "icon", label: "New Comment" }} compact={false} />
        <CommandButton c={{ type: "button", cmd: "ui.dialog", params: { name: "link" }, size: "icon", icon: "link", label: "Link" }} compact={false} />
      </div>
      <HostRow editor={editor} onDone={onDone} />
      <span hidden>{editor.state.rev}</span>
    </div>
  );
}

function selectionAnchor(editor: EditorController, s: EditorSnapshot): DOMRect | null {
  const rects = s.selection.rects;
  if (!rects.length) return null;
  // The topmost rectangle that is on screen.
  let best: DOMRect | null = null;
  for (const r of rects) {
    const c = editor.toClient(r);
    if (!c || c.bottom < 0 || c.top > window.innerHeight) continue;
    if (!best || c.top < best.top) best = c;
  }
  return best;
}

function MiniToolbar({ at, menuOpen, onDone }: { at: { x: number; y: number } | null; menuOpen: boolean; onDone: () => void }) {
  const editor = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  // Above the selection's first line (or above the context menu's point), below that line when
  // there is no room: the anchor is the line, 14px tall from the point.
  const line = at ? new DOMRect(at.x, at.y, 0, 14) : null;
  useAnchoredOverlay(!!at, ref, line, { placement: "top-start", gap: 10 });
  if (!at) return null;
  return createPortal(
    <div
      ref={ref}
      className={`kr-mini${menuOpen ? " is-companion" : ""}`}
      role="toolbar"
      aria-label="Formatting"
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
      }}
    >
      <MiniBar editor={editor} onDone={onDone} />
    </div>,
    document.body,
  );
}

function useMiniToolbar(editor: EditorController, suppressed: boolean) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const doc = () => document.querySelector("[data-kd-document]");
    let pending = false;
    const up = (e: PointerEvent) => {
      if (e.button !== 0 || !doc()?.contains(e.target as Node)) return;
      pending = true;
    };
    const unsub = editor.onPatch(() => {
      const s = editor.state;
      if (s.selection.collapsed || activeContexts(s).has("table") && s.selection.handles?.some((h) => h.kind === "cell")) {
        setAt(null);
        pending = false;
        return;
      }
      if (!pending) return;
      pending = false;
      if (s.selection.handles?.length) return;
      const r = selectionAnchor(editor, s);
      if (r) setAt({ x: r.left, y: r.top });
    });
    const hide = (e: Event) => {
      if (e.type === "keydown" && (e.target as HTMLElement).closest?.(".kr-mini, .kr-popover")) return;
      if (e.type === "pointerdown" && (e.target as HTMLElement).closest?.(".kr-mini, .kr-popover")) return;
      setAt(null);
    };
    window.addEventListener("pointerup", up, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, { capture: true, passive: true });
    return () => {
      unsub();
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide, true);
    };
  }, [editor]);
  return { at: suppressed ? null : at, hide: () => setAt(null) };
}

// ── context menus ────────────────────────────────────────────────────
interface Issue {
  kind?: string;
  message?: string;
  word?: string;
  suggestions?: string[];
}

/** A synonym replaces the word at the caret (its trailing space kept), as one step after Select Word. */
async function replaceWord(editor: EditorController, word: string) {
  if (editor.state.selection.collapsed) await runCommand(editor, "select.word");
  const sel = editor.state.selection.text ?? "";
  const trailing = /\s+$/.exec(sel)?.[0] ?? "";
  await runCommand(editor, "text.insert", { text: word + trailing, raw: true });
}

const linkOf = (s: EditorSnapshot, hover: { href?: string } | null): string | undefined => hover?.href ?? (typeof s.format.extra?.link === "string" ? (s.format.extra.link as string) : undefined);

function buildMenu(s: EditorSnapshot, issue: Issue | null, synonyms: string[], hover: { kind?: string; href?: string; citationId?: string } | null): MenuItem[] {
  const ctx = activeContexts(s);
  const object = ctx.has("picture") || ctx.has("shape") || ctx.has("chart") || ctx.has("smartArt");
  const out: MenuItem[] = [];
  // The proofing rows are the office kit's, as the deck editor's context menu has them.
  if (issue && !object) out.push(...proofMenuItems({ kind: issue.kind ?? "spelling", message: issue.message, suggestions: issue.suggestions }, issue.suggestions ?? [], docxProofActions));
  out.push(
    item("edit.cut", "Cut", undefined, { icon: "cut" }),
    item("edit.copy", "Copy", undefined, { icon: "copy" }),
    item("edit.paste", "Paste", undefined, { icon: "paste" }),
    item("edit.pasteText", "Keep Text Only", undefined, { icon: "pasteText" }),
    item("edit.pasteMerge", "Merge Formatting", undefined, { icon: "pasteMerge" }),
    item("edit.pasteSpecial", "Paste Special…"),
    sep,
  );
  if (hover?.kind === "citation" || ctx.has("citation")) {
    out.push(
      item("ui.citations.edit", "Edit Citation…", { id: hover?.citationId }, { icon: "citation" }),
      item("ui.citations.open", "Open Source in Key", { id: hover?.citationId }),
      item("ui.citations.remove", "Remove Citation", { id: hover?.citationId }),
      item("caret.pastCitation", "Move Past Citation"),
      item("ui.cite.pane", "Show Citations Pane", { show: true }),
      sep,
    );
  } else if (hover?.kind === "link" || typeof s.format.extra?.link === "string") {
    out.push(
      dialog("link", "Edit Link…", {}, { icon: "link" }),
      { cmd: "ui.openLink", label: "Open Link", action: (editor) => linkOf(s, hover) && editor.host.openLink?.(linkOf(s, hover)!), when: () => !!linkOf(s, hover) },
      { cmd: "ui.copyLink", label: "Copy Link", action: () => linkOf(s, hover) && void navigator.clipboard?.writeText(linkOf(s, hover)!), when: () => !!linkOf(s, hover) },
      item("insert.removeLink", "Remove Link", undefined, { icon: "removeLink" }),
      sep,
    );
  }
  if (synonyms.length && !object) out.push(sub("Synonyms", [...synonyms.slice(0, 12).map((w): MenuItem => ({ cmd: "text.insert", label: w, action: (editor) => void replaceWord(editor, w) })), sep, item("review.thesaurus", "Thesaurus…")]));
  if (!object) {
    out.push(
      item("format.fontDialog", "Font…", undefined, { icon: "font" }),
      item("para.dialog", "Paragraph…", undefined, { icon: "paragraphTools" }),
      dialog("link", "Link…", {}, { icon: "link", when: () => hover?.kind !== "link" && typeof s.format.extra?.link !== "string" }),
    );
  }
  out.push(item("review.newComment", "New Comment", undefined, { icon: "newComment" }));
  if (s.commands["fields.toggleCode"]?.enabled === true && (s.format.extra?.inField === true || s.commands["fields.selected"]?.value)) {
    out.push(sep, item("references.updateFields", "Update Field"), item("fields.setCode", "Edit Field…", undefined, { cmd: "ui.dialog", params: { name: "field" } }), item("fields.toggleCode", "Toggle Field Codes"));
  } else if (s.format.extra?.inToc === true) {
    out.push(sep, item("references.updateToc", "Update Table"), item("references.removeToc", "Remove Table of Contents"));
  }
  if (object || ctx.has("table")) out.push(item("view.altTextPane", "View Alt Text…", { value: true }, { icon: "altText" }));
  if (object) out.push(sep);
  if (ctx.has("picture")) {
    out.push(item("ui.changePicture", "Change Picture…", undefined, { icon: "changePicture" }), item("picture.reset", "Reset Picture"), dialog("pictureSize", "Size and Position…"), item("ui.crop", "Crop", undefined, { icon: "crop" }));
  }
  if (object) {
    out.push(item("references.caption", "Insert Caption…", undefined, { icon: "caption" }), sub("Wrap Text", wrapMenu), item("arrange.bringForward", "Bring Forward"), item("arrange.sendBackward", "Send Backward"));
    if (ctx.has("shape")) out.push(item("view.formatShapePane", "Format Shape…", { value: true }, { icon: "formatShapePane" }));
  }
  if (ctx.has("table")) {
    out.push(
      sep,
      sub("Insert", [item("table.insertColumnLeft", "Insert Columns to the Left"), item("table.insertColumnRight", "Insert Columns to the Right"), item("table.insertRowAbove", "Insert Rows Above"), item("table.insertRowBelow", "Insert Rows Below"), dialog("insertCells", "Insert Cells…")]),
      sub("Delete", [item("table.deleteCells", "Delete Cells…"), item("table.deleteColumn", "Delete Columns"), item("table.deleteRow", "Delete Rows"), item("table.deleteTable", "Delete Table")]),
      item("table.merge", "Merge Cells", undefined, { when: (st) => st.commands["table.merge"]?.enabled === true }),
      dialog("splitCells", "Split Cells…"),
      item("table.distributeRows", "Distribute Rows Evenly"),
      item("table.distributeColumns", "Distribute Columns Evenly"),
      sub("AutoFit", [item("table.autofit", "AutoFit to Contents", { mode: "contents" }), item("table.autofit", "AutoFit to Window", { mode: "window" }), item("table.autofit", "Fixed Column Width", { mode: "fixed" })]),
      item("table.textDirection", "Text Direction…"),
      item("references.caption", "Insert Caption…"),
      dialog("tableProperties", "Table Properties…"),
    );
  }
  return out;
}

function ContextMenu({ request, onClose }: { request: NonNullable<EditorSnapshot["contextMenu"]>; onClose: () => void }) {
  const editor = useEditor();
  const [spec, setSpec] = useState<MenuItem[] | null>(null);
  useEffect(() => {
    let live = true;
    const s = editor.state;
    const ctx = activeContexts(s);
    const object = ctx.has("picture") || ctx.has("shape") || ctx.has("chart");
    const hover = request.hover ? { kind: request.hover.kind, href: request.hover.href, citationId: request.hover.citationId } : null;
    setSpec(buildMenu(s, null, [], hover));
    if (object || ctx.has("equation")) return;
    void Promise.all([
      ask<Issue | null>(editor, "review.suggestions", {}, null),
      ask<{ synonyms?: string[] } | null>(editor, "review.thesaurus", { word: s.selection.text || undefined }, null),
    ]).then(([issue, thes]) => {
      if (!live) return;
      const syn = Array.isArray(thes?.synonyms) ? thes!.synonyms!.filter((x): x is string => typeof x === "string") : [];
      setSpec(buildMenu(editor.state, issue && (issue.suggestions || issue.kind) ? issue : null, syn, hover));
    });
    return () => {
      live = false;
    };
  }, [request, editor]);
  if (!spec) return null;
  return <MenuPopover anchor={{ x: request.clientX, y: request.clientY }} spec={spec} onClose={onClose} label="Context menu" />;
}

/** Mini toolbar and context menus, drawn above the document. */
export function RibbonOverlays() {
  const editor = useEditor();
  const request = useEditorState((s) => s.contextMenu);
  const textMenu = useEditorState((s) => {
    const ctx = activeContexts(s);
    return !!s.contextMenu && !ctx.has("picture") && !ctx.has("shape") && !ctx.has("chart") && !ctx.has("equation") && !s.selection.handles?.some((h) => h.kind === "cell");
  });
  const mini = useMiniToolbar(editor, !!request);
  const close = () => {
    editor.closeContextMenu();
  };
  // A host entry ran: the toolbar (and a context menu it sat above) goes.
  const done = () => {
    mini.hide();
    if (request) close();
  };
  return (
    <>
      {request && <ContextMenu key={`${request.clientX},${request.clientY}`} request={request} onClose={close} />}
      <MiniToolbar at={request && textMenu ? { x: request.clientX, y: request.clientY } : mini.at} menuOpen={!!request} onDone={done} />
    </>
  );
}

