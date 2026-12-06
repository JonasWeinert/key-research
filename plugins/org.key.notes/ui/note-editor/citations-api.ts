// A note's citations as every writing surface gives them: the office kit's `CitationsApi`
// (@key/office-kit/citations/surface). Key's Citations pane, the card over a citation and the
// status item are the documents' own, driven through it. A note's citations are Key's and cite
// library works (a `doc:` work pasted from a document stays the document's), so what only
// documents have (other managers' citations, likely matches, round trips) is empty here.
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { isDocId } from "../../../../apps/key-office/apps/key/src/renderer/citation-model/model";
import { originsOf, type CitationInfo, type CitationsApi, type CitationsSnapshot, type WorkInfo } from "../../../../apps/key-office/apps/key/src/renderer/citation-model/surface";
import type { CiteStatus, LibStatus } from "@key/office-kit/citations/library";
import type { StyleInfo } from "@key/office-kit/citations/session";
import { setCitationMarks } from "./citation-unit";
import { checkCitations, citeState, hasBibliography, noteCitations, placeCitation, rewriteCitations, scheduleRefresh, subscribeCites, type CitationLink } from "./citations";
import { getRuntime } from "./runtime";
import { openCitedSource } from "../../../../apps/key-office/apps/key/src/renderer/note-sources";
import { shellContext } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { CitedWork, NoteCiteItem } from "./types";

/** Citation ids are their place in the note ("c0", "c1"…): what the pane shows is always the note
 *  as it is now, and a citation's id moves with the citations before it. */
export const citationId = (index: number) => `c${index}`;
/** The id of the citation at a position in the note. */
export function citationIdAt(editor: Editor, pos: number): string | null {
  const i = noteCitations(editor.state.doc).findIndex((c) => pos >= c.from && pos <= c.to);
  return i < 0 ? null : citationId(i);
}
const indexOf = (id: string) => (/^c(\d+)$/.test(id) ? Number(id.slice(1)) : -1);

const CONTEXT = 60;
/** "In text" rows' snippet: the words before and after a citation, within its block. */
function around(editor: Editor, link: CitationLink) {
  const $from = editor.state.doc.resolve(link.from);
  const start = $from.start();
  const end = $from.end();
  const before = editor.state.doc.textBetween(Math.max(start, link.from - CONTEXT), link.from, " ", " ");
  const after = editor.state.doc.textBetween(link.to, Math.min(end, link.to + CONTEXT), " ", " ");
  return { before: before.replace(/^\S*\s/, ""), after: after.replace(/\s\S*$/, "") };
}

/** The citation's works together: all in the library, some, none, or not known yet. */
export function citeStatusOf(statuses: LibStatus[]): { status: CiteStatus; reason: string } {
  if (!statuses.length || statuses.some((s) => s === "unknown")) return { status: "unknown", reason: "" };
  const inLibrary = statuses.filter((s) => s === "certain").length;
  if (inLibrary === statuses.length) return { status: "in", reason: statuses.length === 1 ? "In your library" : "All in your library" };
  if (!inLibrary) return { status: "none", reason: statuses.length === 1 ? "Not in your library" : "None in your library" };
  return { status: "partly", reason: "Some aren’t in your library" };
}

/** A pane's snapshot of a note's citations (pure, for tests and the API below). */
export function noteSnapshot(input: {
  links: CitationLink[];
  context: (link: CitationLink) => { before: string; after: string };
  works: Map<string, CitedWork | null>;
  issues: { severity: string; message: string; sourceId?: string; citations: number[] }[];
  style: string;
  styles: StyleInfo[];
  styleClass?: string;
  rendering: boolean;
  failed: boolean;
  canCheck: boolean;
  selected: string | null;
  focus: { work: string; index: number } | null;
}): CitationsSnapshot {
  const { links, works } = input;
  const flagOfWork = new Map<string, string>();
  const flagOfCitation = new Map<number, string[]>();
  for (const issue of input.issues) {
    if (issue.severity === "info") continue;
    if (issue.sourceId && !flagOfWork.has(issue.sourceId)) flagOfWork.set(issue.sourceId, issue.message);
    for (const c of issue.citations) flagOfCitation.set(c, [...(flagOfCitation.get(c) ?? []), issue.message]);
  }
  const statusOf = (id: string): { status: LibStatus; reason: string } => {
    if (isDocId(id)) return { status: "none", reason: "Kept only in the document it came from" };
    if (!works.has(id)) return { status: "unknown", reason: "" };
    return works.get(id) ? { status: "certain", reason: "In your library" } : { status: "none", reason: "Not in your library" };
  };
  const order: string[] = [];
  const citedBy = new Map<string, string[]>();
  const texts = new Map<string, string[]>();
  const citations: CitationInfo[] = links.map((link, i) => {
    const id = citationId(i);
    const ids = [...new Set(link.items.map((item) => item.id))];
    for (const w of ids) {
      if (!citedBy.has(w)) {
        order.push(w);
        citedBy.set(w, []);
        texts.set(w, []);
      }
      citedBy.get(w)!.push(id);
      const t = texts.get(w)!;
      if (link.text && !t.includes(link.text)) t.push(link.text);
    }
    const st = citeStatusOf(link.items.map((item) => statusOf(item.id).status));
    const flag = flagOfCitation.get(i)?.join("\n");
    return {
      id,
      foreign: false,
      origin: "key",
      originName: "Key",
      text: link.text,
      ...input.context(link),
      noteIndex: 0,
      works: link.items.map((item) => item.id),
      items: link.items,
      status: st.status,
      reason: st.reason,
      ...(flag ? { flag } : {}),
      docOnly: link.items.some((item) => isDocId(item.id)),
    };
  });
  const workInfos: WorkInfo[] = order.map((key, i) => {
    const w = works.get(key) ?? undefined;
    const st = statusOf(key);
    const list = citedBy.get(key)!;
    const flag = flagOfWork.get(key) ?? (w?.flag === "retracted" ? "Retracted" : undefined);
    return {
      key,
      number: i + 1,
      title: w?.title ?? "",
      authors: w?.authors ?? "",
      authorList: [],
      ...(w?.year ? { year: w.year } : {}),
      ...(w?.container ? { container: w.container } : {}),
      ...(w?.type ? { type: w.type } : {}),
      ...(w?.doi ? { doi: w.doi } : {}),
      ...(st.status === "certain" ? { libraryId: key } : {}),
      ...(isDocId(key) ? { docId: key } : {}),
      citeId: key,
      status: st.status,
      reason: st.reason,
      decided: false,
      origins: ["key"],
      originNames: ["Key"],
      count: list.length,
      citations: list,
      inText: texts.get(key) ?? [],
      keyCited: true,
      foreignCitations: [],
      ...(flag ? { flag } : {}),
    };
  });
  const focusWork = input.focus ? workInfos.find((w) => w.key === input.focus!.work) : undefined;
  return {
    ready: true,
    citations,
    works: workInfos,
    origins: originsOf(citations, ["key"]),
    linkable: { citations: 0, works: 0 },
    style: input.style,
    styles: input.styles,
    styleClass: input.styleClass === "note" ? "note" : "in-text",
    rendering: input.rendering,
    checking: false,
    ...(input.failed ? { failed: "Citations couldn’t be formatted: the citation engine isn’t available." } : {}),
    problems: input.issues.filter((i) => i.severity !== "info").length,
    canAdd: false,
    canCheck: input.canCheck,
    selected: input.selected,
    focus: input.focus && focusWork ? { work: input.focus.work, index: input.focus.index, total: focusWork.citations.length } : null,
  };
}

const apis = new WeakMap<Editor, CitationsApi>();

/** The note's citations API (one per editor). */
export function noteCitationsApi(editor: Editor): CitationsApi {
  let api = apis.get(editor);
  if (!api) apis.set(editor, (api = createApi(editor)));
  return api;
}

function createApi(editor: Editor): CitationsApi {
  const listeners = new Set<() => void>();
  const works = new Map<string, CitedWork | null>();
  const describing = new Set<string>();
  let styles: StyleInfo[] = [];
  let stylesLoaded = false;
  let selected: string | null = null;
  let focus: { work: string; index: number } | null = null;
  let rev = 0;
  let cached: { deps: unknown[]; snap: CitationsSnapshot } | null = null;
  const changed = () => {
    rev++;
    listeners.forEach((l) => l());
  };

  const describe = (ids: string[]) => {
    const runtime = getRuntime(editor);
    const wanted = ids.filter((id) => !isDocId(id) && !works.has(id) && !describing.has(id));
    if (!wanted.length || !runtime?.describeWorks) return;
    wanted.forEach((id) => describing.add(id));
    void runtime
      .describeWorks(wanted)
      .then((found) => {
        const byId = new Map(found.map((w) => [w.id, w]));
        for (const id of wanted) works.set(id, byId.get(id) ?? null);
      })
      .catch(() => undefined)
      .finally(() => {
        wanted.forEach((id) => describing.delete(id));
        changed();
      });
  };
  const loadStyles = () => {
    const runtime = getRuntime(editor);
    if (stylesLoaded || !runtime?.listStyles) return;
    stylesLoaded = true;
    void runtime
      .listStyles()
      .then((list) => {
        styles = list.styles.map((s) => ({ id: s.id, title: s.title, class: (s as { class?: string }).class === "note" ? "note" : "in-text" }));
        changed();
      })
      .catch(() => (stylesLoaded = false));
  };

  const links = () => noteCitations(editor.state.doc);
  const snapshot = (): CitationsSnapshot => {
    const state = citeState(editor);
    const doc = editor.state.doc;
    const deps = [doc, state, rev, selected, focus];
    if (cached && deps.every((d, i) => d === cached!.deps[i])) return cached.snap;
    const runtime = getRuntime(editor);
    const list = links();
    loadStyles();
    describe(list.flatMap((l) => l.items.map((i) => i.id)));
    const snap = noteSnapshot({
      links: list,
      context: (link) => around(editor, link),
      works,
      issues: state.issues ?? [],
      style: runtime?.citationStyle().style ?? "",
      styles,
      styleClass: state.style?.class,
      rendering: !!state.rendering,
      failed: !!state.failed,
      canCheck: !!runtime?.checkNote,
      selected,
      focus,
    });
    cached = { deps, snap };
    return snap;
  };

  const linkOf = (id: string) => links()[indexOf(id)];
  const show = (link: CitationLink, options?: { focus?: boolean }) => {
    if (editor.isDestroyed) return;
    const { state, view } = editor;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, link.from, link.to)).scrollIntoView());
    if (options?.focus !== false) view.focus();
  };
  const mark = () => {
    if (editor.isDestroyed) return;
    const list = links();
    if (focus) {
      const w = focus.work;
      const ofWork = list.filter((l) => l.items.some((i) => i.id === w));
      setCitationMarks(
        editor.view,
        ofWork.map((l, i) => ({ from: l.from, to: l.to, current: i === focus!.index })),
      );
    } else setCitationMarks(editor.view, []);
  };
  /** The caret's place for a new citation: after the selection. */
  const caret = () => ({ from: editor.state.selection.to, to: editor.state.selection.to });

  // Citations the note's own changes move: what is lit follows (decorations map), the rest is read again.
  const onTransaction = () => {
    if (selected !== null && !editor.isDestroyed) {
      const link = linkOf(selected);
      const sel = editor.state.selection;
      if (!link || sel.from !== link.from || sel.to !== link.to) {
        selected = null;
        changed();
        return;
      }
    }
    listeners.forEach((l) => l());
  };

  return {
    subscribe: (listener) => {
      if (!listeners.size) editor.on("transaction", onTransaction);
      listeners.add(listener);
      const off = subscribeCites(editor, listener);
      return () => {
        off();
        listeners.delete(listener);
        if (!listeners.size) editor.off("transaction", onTransaction);
      };
    },
    snapshot,
    work: (key) => snapshot().works.find((w) => w.key === key),
    citation: (id) => snapshot().citations.find((c) => c.id === id),
    rectOf: (id) => {
      const link = linkOf(id);
      if (!link || editor.isDestroyed) return null;
      try {
        const a = editor.view.coordsAtPos(link.from, 1);
        const b = editor.view.coordsAtPos(link.to, -1);
        return new DOMRect(Math.min(a.left, b.left), a.top, Math.max(1, Math.abs(b.right - a.left)), Math.max(a.bottom, b.bottom) - a.top);
      } catch {
        return null;
      }
    },
    showCitation: async (id, options) => {
      const link = linkOf(id);
      if (!link) return;
      if (options?.edit) {
        getRuntime(editor)?.pickCitation({ from: link.from, to: link.to });
        return;
      }
      show(link, options);
      selected = id;
      changed();
    },
    focusWork: (key, step = 1) => {
      const ofWork = links().filter((l) => l.items.some((i) => i.id === key));
      if (!ofWork.length) return;
      const index = focus?.work === key ? (((focus.index + step) % ofWork.length) + ofWork.length) % ofWork.length : step < 0 ? ofWork.length - 1 : 0;
      focus = { work: key, index };
      show(ofWork[index], { focus: false });
      mark();
      changed();
    },
    clearFocus: () => {
      if (!focus) return;
      focus = null;
      mark();
      changed();
    },
    openWork: (key, from) => {
      const runtime = getRuntime(editor);
      if (!runtime) return;
      const cited = from?.citationId ? linkOf(from.citationId)?.items.find((i) => i.id === key) : undefined;
      // S10: a cited work opens beside the note; ⌥ opens it in a tab instead. V8: at the cited
      // place (its page, chapter, figure …), found by library.source.openAt.
      const placement = from?.placement ?? citedPlacement();
      void openCitedSource(shellContext().workspaceId, key, cited ?? {}, (page) => runtime.open(key, page, undefined, placement), placement);
    },
    // A note's works are the library's: nothing to add (a `doc:` work is added from its document).
    addWorks: async (keys) => keys.map((k) => (works.get(k) ? k : null)),
    convert: async () => undefined,
    decide: async () => undefined,
    linkToLibrary: async () => 0,
    citeAgain: async (key) => {
      if (editor.isDestroyed || !editor.isEditable) return;
      await placeCitation(editor, caret(), [{ id: key }]);
    },
    replaceWork: async (key) => {
      const runtime = getRuntime(editor);
      const first = links().find((l) => l.items.some((i) => i.id === key));
      if (!runtime || !first) return;
      const picked = await runtime.chooseWorks([], { from: first.from, to: first.to });
      const next = picked?.[0];
      if (!next || next.id === key || editor.isDestroyed) return;
      rewriteCitations(editor, (item) => (item.id === key ? { ...item, id: next.id } : item));
    },
    removeWork: async (key) => {
      if (!editor.isDestroyed) rewriteCitations(editor, (item: NoteCiteItem) => (item.id === key ? null : item));
    },
    insertCitation: async () => getRuntime(editor)?.pickCitation(caret()),
    setStyle: async (style) => {
      const runtime = getRuntime(editor);
      if (!runtime?.setCitationStyle) return;
      runtime.setCitationStyle({ ...runtime.citationStyle(), style: style || undefined });
      // The prop arrives with the next render: format after it.
      setTimeout(() => scheduleRefresh(editor, 0), 30);
    },
    useKeyFormat: async () => undefined,
    insertBibliography: async () => {
      if (editor.isDestroyed || !editor.isEditable) return;
      if (hasBibliography(editor.state.doc)) {
        let at = -1;
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === "noteBibliography" && at < 0) at = pos;
          return at < 0;
        });
        if (at >= 0) editor.chain().focus().setNodeSelection(at).scrollIntoView().run();
        return;
      }
      editor
        .chain()
        .focus()
        .insertContentAt(editor.state.doc.content.size, [{ type: "noteBibliography", attrs: { title: "References" } }, { type: "paragraph" }])
        .run();
      scheduleRefresh(editor, 30);
    },
    refresh: async () => scheduleRefresh(editor, 0),
    check: async () => checkCitations(editor),
  };
}

/** Where a cited work opens (S10): beside the note, or in a tab while ⌥ is held. */
export function citedPlacement(event: { altKey?: boolean } | undefined = globalThis.window?.event as MouseEvent | KeyboardEvent | undefined): "tab" | "split" {
  return event?.altKey ? "tab" : "split";
}
