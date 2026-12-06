// Citations remain source objects whose hyperlink is the public citation page (D1).
// Rust formats their text and builds the href; `cite` preserves the complete citation group,
// locators, prefixes and author modes. Older key://source links remain readable, including
// links without a cite parameter, whose page anchor supplies the locator.
// All of a note's citations and its Bibliography block are rendered in one call to the
// engine, so numbering, ibid and disambiguation hold across the note, and again whenever the
// citations, the order or the style change. The reference checker runs after each render.
import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { citeHref as sharedCiteHref, citeParamItems, linkGroup } from "../../../../apps/key-office/apps/key/src/renderer/citation-model/model";
import { citationMarks, citationUnit } from "./citation-unit";
import { getRuntime } from "./runtime";
import { itemFromHref } from "./types";
import type { NoteCheckIssue, NoteCiteItem, NoteCiteResult } from "./types";

/** Fired on window when the chosen citation style or language changes. */
export { CITATION_STYLE_EVENT } from "../../../../apps/key-office/apps/key/src/renderer/item-link";
import { CITATION_STYLE_EVENT } from "../../../../apps/key-office/apps/key/src/renderer/item-link";

export interface CitationLink {
  from: number;
  to: number;
  id: string;
  /** 0-based page from the link's anchor. */
  page?: number;
  text: string;
  href: string;
  /** The works cited (the link's `cite` parameter, or its source and page). */
  items: NoteCiteItem[];
  /** Written by the picker (has a `cite` parameter), not only recognised by its text. */
  explicit: boolean;
  /** One link per work: the citation's group id and each of its links. */
  group?: string;
  hrefs: string[];
}

/** "(Palma et al., 2022, p. 4)", "[3]", "[3, p. 4]", "³": text that is a citation, not a title. */
export const looksLikeCitation = (text: string) => {
  const t = text.trim();
  return /^\(.+\)$/.test(t) || /^\[[^\]]{1,40}\]$/.test(t) || /^[\d,–-]{1,12}$/.test(t);
};

const pageOf = (anchor?: string) => (anchor?.startsWith("page:") ? Number(anchor.slice(5)) : undefined);

// ── The `cite` parameter ──────────────────────────────────────────────────────
// One address for citations on every writing surface (notes, documents, decks): the office
// kit's model writes and reads it, so a citation copied between them stays the same citation.

/** The link a citation of these works makes. */
export const citeHref = (items: NoteCiteItem[]): string => sharedCiteHref(items);

/** The works a citation link's `cite` parameter names, if it has one. */
export const citeItemsOf = (href: string | null | undefined): NoteCiteItem[] | null => citeParamItems(href);

// ── Finding citations ─────────────────────────────────────────────────────────

/** Links to sources in document order, adjacent text with the same link joined. */
export function sourceLinks(doc: PMNode): CitationLink[] {
  const out: CitationLink[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    const href = node.marks.find((m) => m.type.name === "link")?.attrs.href as string | undefined;
    const item = itemFromHref(href);
    if (!item || item.kind !== "source" || !href) return;
    const last = out[out.length - 1];
    if (last && last.to === pos && last.hrefs.at(-1) === href) {
      last.to = pos + node.nodeSize;
      last.text += node.text ?? "";
      return;
    }
    const page = pageOf(item.anchor);
    const items = citeItemsOf(href);
    const group = linkGroup(href);
    // One link per work: the next link of the same citation (its group, right after it in the
    // same paragraph, with at most a separator between) joins it.
    if (last && group && last.group === group && pos >= last.to && pos - last.to <= 4 && doc.resolve(last.to).parent === doc.resolve(pos).parent && !/[\p{L}\p{N}]/u.test(doc.textBetween(last.to, pos))) {
      last.text += doc.textBetween(last.to, pos) + (node.text ?? "");
      last.to = pos + node.nodeSize;
      last.hrefs.push(href);
      return;
    }
    out.push({
      from: pos,
      to: pos + node.nodeSize,
      id: item.id,
      page,
      text: node.text ?? "",
      href,
      items: items ?? [{ id: item.id, ...(page !== undefined && page >= 0 ? { locator: String(page + 1) } : {}) }],
      explicit: !!items,
      ...(group ? { group } : {}),
      hrefs: [href],
    });
  });
  return out;
}

/** The note's citations, in order: links written as citations, or whose text is one. */
export const noteCitations = (doc: PMNode) => sourceLinks(doc).filter((l) => l.explicit || looksLikeCitation(l.text));

/** The citation at a document position, if any. */
export function citationAt(doc: PMNode, pos: number): CitationLink | undefined {
  return noteCitations(doc).find((c) => pos >= c.from && pos <= c.to);
}

/** Every source the note refers to, in order of first mention (citations, links, quotes, embeds). */
export function citedSources(doc: PMNode): string[] {
  const ids: string[] = [];
  const add = (id?: unknown) => typeof id === "string" && id && !ids.includes(id) && ids.push(id);
  doc.descendants((node) => {
    if (node.type.name === "sourceQuote") add(node.attrs.source);
    else if (node.type.name === "sourceEmbed") add(node.attrs.id);
    else if (node.isText) {
      const href = node.marks.find((m) => m.type.name === "link")?.attrs.href;
      const item = itemFromHref(href);
      if (item?.kind !== "source") return;
      const cited = citeItemsOf(href);
      if (cited) cited.forEach((i) => add(i.id));
      else add(item.id);
    }
  });
  return ids;
}

export function hasBibliography(doc: PMNode) {
  let found = false;
  doc.descendants((node) => {
    if (node.type.name === "noteBibliography") found = true;
    return !found;
  });
  return found;
}

// ── What the last render and check found, per editor ─────────────────────────

export interface CiteState {
  bibliography?: NoteCiteResult["bibliography"];
  style?: NoteCiteResult["style"];
  issues?: NoteCheckIssue[];
  /** The render failed (the engine is unavailable): the block says so. */
  failed?: boolean;
  /** The engine is formatting the citations. */
  rendering?: boolean;
}
const states = new WeakMap<Editor, { state: CiteState; listeners: Set<() => void> }>();
function entry(editor: Editor) {
  let found = states.get(editor);
  if (!found) states.set(editor, (found = { state: {}, listeners: new Set() }));
  return found;
}
export const citeState = (editor: Editor): CiteState => entry(editor).state;
export function subscribeCites(editor: Editor, listener: () => void) {
  const { listeners } = entry(editor);
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
function publish(editor: Editor, patch: Partial<CiteState>) {
  const e = entry(editor);
  e.state = { ...e.state, ...patch };
  e.listeners.forEach((l) => l());
}

const citationKey = (doc: PMNode, style: unknown) =>
  JSON.stringify([noteCitations(doc).map((l) => l.items), citedSources(doc), hasBibliography(doc), style]);

/** Renders the note's citations and reference list again and puts the new text in place. */
export async function refreshCitations(editor: Editor) {
  const runtime = getRuntime(editor);
  if (!runtime?.renderNote || editor.isDestroyed) return;
  const style = runtime.citationStyle();
  const links = noteCitations(editor.state.doc);
  const ids = citedSources(editor.state.doc);
  const bibliography = hasBibliography(editor.state.doc);
  if (!links.length && !(bibliography && ids.length)) {
    publish(editor, { bibliography: bibliography ? { entries: [], hangingIndent: true } : undefined, issues: [], failed: false, rendering: false });
    return;
  }
  const key = citationKey(editor.state.doc, style);
  let out: NoteCiteResult;
  publish(editor, { rendering: true });
  try {
    out = await runtime.renderNote({ ...style, citations: links.map((l) => ({ items: l.items, ...(l.group ? { group: l.group } : {}) })), ids, bibliography });
  } catch {
    if (!editor.isDestroyed) publish(editor, { failed: true, rendering: false });
    return;
  }
  if (editor.isDestroyed) return;
  publish(editor, { bibliography: out.bibliography, style: out.style, failed: false, rendering: false });
  // The note changed while the engine worked: the next pass picks it up.
  if (citationKey(editor.state.doc, runtime.citationStyle()) !== key) return;
  if (editor.isEditable) {
    const now = noteCitations(editor.state.doc);
    const { tr, schema } = editor.state;
    let changed = false;
    for (let i = now.length - 1; i >= 0; i--) {
      const link = now[i];
      const text = out.citations[i]?.trim();
      const pieces = written(out.pieces?.[i], out.citations[i]);
      const href = out.hrefs?.[i] || link.href;
      if (!text || (!link.explicit && !looksLikeCitation(text))) continue;
      const marks = (editor.state.doc.nodeAt(link.from)?.marks ?? []).filter(m => m.type.name !== "link");
      if (pieces) {
        // One link per work, as Key's citation module cut the citation.
        if (pieces.map((p) => p.text).join("") === link.text && pieces.map((p) => p.href).join(" ") === link.hrefs.join(" ")) continue;
        tr.replaceWith(link.from, link.to, pieceNodes(schema, pieces, marks));
      } else {
        if (text === link.text && href === link.href) continue;
        tr.replaceWith(link.from, link.to, schema.text(text, [...marks, schema.marks.link.create({ href })]));
      }
      changed = true;
    }
    if (changed) editor.view.dispatch(tr.setMeta("addToHistory", false));
  }
  void checkCitations(editor);
}

/** The reference checker over the note as it is now. */
export async function checkCitations(editor: Editor) {
  const runtime = getRuntime(editor);
  if (!runtime?.checkNote || editor.isDestroyed) return;
  const doc = editor.state.doc;
  const citations = noteCitations(doc).map((l) => ({ items: l.items }));
  const listed = hasBibliography(doc) ? (citeState(editor).bibliography?.entries.map((e) => e.id) ?? citedSources(doc)) : undefined;
  if (!citations.length && !listed?.length) return publish(editor, { issues: [] });
  const issues = await runtime.checkNote({ ...runtime.citationStyle(), citations, bibliographyIds: listed }).catch(() => undefined);
  if (issues && !editor.isDestroyed) publish(editor, { issues });
}

// ── Editing ───────────────────────────────────────────────────────────────────

type Piece = { text: string; href: string };
/** A citation's pieces when each is linked and they make its text (one link per work). */
function written(pieces: { text: string; href?: string }[] | undefined, text: string | undefined): Piece[] | undefined {
  if (!pieces?.length || !pieces.every((p) => p.href && itemFromHref(p.href)?.kind === "source") || pieces.map((p) => p.text).join("") !== text) return undefined;
  return pieces as Piece[];
}
const pieceNodes = (schema: Editor["schema"], pieces: Piece[], marks: readonly import("@tiptap/pm/model").Mark[]) =>
  pieces.filter((p) => p.text).map((p) => schema.text(p.text, [...marks, schema.marks.link.create({ href: p.href })]));

/** Puts a citation of `items` at `range` (the picker's trigger, or the citation edited). */
export async function placeCitation(editor: Editor, range: { from: number; to: number }, items: NoteCiteItem[], text?: string): Promise<boolean> {
  let href = citeHref(items);
  let label = text?.trim() || "(…)";
  let pieces: Piece[] | undefined;
  const runtime = getRuntime(editor);
  if (runtime?.renderNote) {
    const doc = editor.state.doc, selection = editor.state.selection;
    try {
      const out = await runtime.renderNote({ ...runtime.citationStyle(), citations: [{items}], ids: items.map(i=>i.id), bibliography: false });
      if (editor.isDestroyed || editor.state.doc !== doc || !selection.eq(editor.state.selection)) return false;
      href = out.hrefs?.[0] || href;
      label = text?.trim() || out.citations[0]?.trim() || label;
      if (!text?.trim()) pieces = written(out.pieces?.[0], out.citations[0]?.trim());
    } catch {
      if (!editor.isDestroyed) publish(editor, {failed: true});
      return false;
    }
  }
  const replacing = !!citationAt(editor.state.doc, range.from) && range.to > range.from;
  editor
    .chain()
    .focus()
    .insertContentAt(range, [...(pieces ?? [{ text: label, href }]).map((p) => ({ type: "text", text: p.text, marks: [{ type: "link", attrs: { href: p.href } }] })), ...(replacing ? [] : [{ type: "text", text: " " }])])
    .run();
  scheduleRefresh(editor, 30);
  return true;
}

export function removeCitation(editor: Editor, range: { from: number; to: number }) {
  const { doc } = editor.state;
  // The space left behind goes too.
  const after = doc.textBetween(range.to, Math.min(range.to + 1, doc.content.size));
  const before = range.from > 0 ? doc.textBetween(range.from - 1, range.from) : "";
  const to = after === " " && (before === " " || before === "") ? range.to + 1 : range.to;
  const from = after !== " " && before === " " ? range.from - 1 : range.from;
  editor.chain().focus().deleteRange({ from, to }).run();
}

/** Rewrites citations: each item `fn` returns changed (null drops it). */
export function rewriteCitations(editor: Editor, fn: (item: NoteCiteItem, citation: number, index: number) => NoteCiteItem | null) {
  const links = noteCitations(editor.state.doc);
  const { tr, schema } = editor.state;
  let changed = false;
  for (let c = links.length - 1; c >= 0; c--) {
    const link = links[c];
    const next: NoteCiteItem[] = [];
    link.items.forEach((item, i) => {
      const out = fn(item, c, i);
      if (out && !next.some((n) => n.id === out.id)) next.push(out);
    });
    if (JSON.stringify(next) === JSON.stringify(link.items)) continue;
    changed = true;
    if (!next.length) tr.delete(link.from, link.to);
    else {
      const marks = (editor.state.doc.nodeAt(link.from)?.marks ?? []).filter((m) => m.type.name !== "link");
      tr.replaceWith(link.from, link.to, schema.text(link.text || "(…)", [...marks, schema.marks.link.create({ href: citeHref(next) })]));
    }
  }
  if (changed) editor.view.dispatch(tr);
  scheduleRefresh(editor, 30);
  return changed;
}

const refreshers = new WeakMap<Editor, (force: boolean, delay: number) => void>();
/** Renders again soon (after an edit the picker or a fix made). */
export const scheduleRefresh = (editor: Editor, delay = 50) => refreshers.get(editor)?.(true, delay);

export const CitationRefresh = Extension.create({
  name: "noteCitationRefresh",
  onCreate() {
    const editor = this.editor;
    let timer: number | undefined;
    let last = "";
    const schedule = (force: boolean, delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const key = citationKey(editor.state.doc, getRuntime(editor)?.citationStyle());
        if (!force && key === last) return;
        last = key;
        void refreshCitations(editor);
      }, delay);
    };
    refreshers.set(editor, schedule);
    const onStyle = () => schedule(true, 50);
    const onUpdate = () => schedule(false, 1200);
    window.addEventListener(CITATION_STYLE_EVENT, onStyle);
    editor.on("update", onUpdate);
    schedule(true, 300);
    (this.storage as { stop?: () => void }).stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener(CITATION_STYLE_EVENT, onStyle);
      editor.off("update", onUpdate);
    };
  },
  onDestroy() {
    (this.storage as { stop?: () => void }).stop?.();
  },
  addStorage() {
    return {} as { stop?: () => void };
  },
  // A citation is one unit (citation-unit.ts), and the citations the Citations pane lights up.
  // ⌃⌘C: cite here, or change the citation the cursor is in (⌘⇧C copies a reference app-wide);
  // ⌃⌘⇧C is left to the note's tab (the Citations pane). Not a keymap binding: ProseMirror's
  // keymap runs a binding without Shift for the same keys with it.
  addProseMirrorPlugins() {
    const editor = this.editor;
    const cite = () => {
      const runtime = getRuntime(editor);
      if (!runtime || !editor.isEditable) return false;
      const { from, to } = editor.state.selection;
      // A selection stays: the citation goes after it.
      const at = citationAt(editor.state.doc, from);
      runtime.pickCitation(at ? { from: at.from, to: at.to } : { from: to, to });
      return true;
    };
    return [citationUnit((c) => getRuntime(editor)?.pickCitation(c), cite), citationMarks()];
  },
});
