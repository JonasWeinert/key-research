import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { webAction } from "./actions";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
import { readerNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/reader-navigation";
import { installVim, registerNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/navigation";
import { useKeyboardPreferences } from "../../../apps/key-office/apps/key/src/renderer/commands/useKeyboardPreferences";
import { currentPlatform, matchesBinding } from "../../../apps/key-office/apps/key/src/renderer/commands/keys";
import { withKeys } from "../../../apps/key-office/apps/key/src/renderer/contributions/shortcuts";
// A saved web page, read offline and annotated like a PDF. The page is shown in a sandboxed
// frame that runs no scripts (none are kept, and the frame may not run any) and makes no
// requests (its Content-Security-Policy allows only inlined data). The reader reaches into
// the frame's document to select, highlight and scroll; highlights are the library's
// annotations, anchored by text quote and position (web-anchors.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { iconUrl } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { bridge, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { openItemAt, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { describeRange, locate, offsetOf, rangeFor, textIndex, unwrap, wrapRange, type WebAnchor } from "./web-anchors";
import type { Annotation } from "../../../apps/key-office/apps/key/src/renderer/annotations/annotation";
import { takeWebFocus, webPanelStatusItems, WEB_FOCUS_EVENT, type WebFocus } from "./web-page-open";
import { SelectionMenu, contributedTools } from "@key-reader/ui/SelectionMenu";
import { useTextSelectionMenu } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import type { ReadingModeHandle, ReadingModeState, ReadingReply, ReadingSelection, ReaderSelectionAction, Stretch, Typography, WebReadingBackend } from "../../org.key.pdf/ui/api";
import type { PdfReading } from "../../org.key.pdf/ui/api";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { writeQuoteClipboard } from "./deps";
import { quoteAttribution } from "./deps";
import { AnnotationText } from "./deps";
import { drawHighlightMarkers, inFrameView } from "./web-highlight-markers";
import { colorRgb, paletteId, paletteLabel, usePalette } from "../../../apps/key-office/apps/key/src/renderer/annotations/palette";
import { annotationPhrase, spokenColor } from "../../../apps/key-office/apps/key/src/renderer/annotations/spoken";
import { promotedText, useIdeas, usePromotedIdeas } from "../../../apps/key-office/apps/key/src/renderer/annotations/ideas";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { markKindOf, storedMarkKind, useMarkKind } from "../../../apps/key-office/apps/key/src/renderer/annotations/mark-kind";
import { highlightUsage } from "./deps";
import { openNoteAt } from "./deps";
import { HighlightInfo } from "@key-reader/pdfjs/HighlightInfo";
import { MarkdownContent } from "@key-reader/ui/MarkdownEditor";
import { CommentNote, CommentNoteEditor } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { useStatusItems } from "../../../apps/key-office/apps/key/src/renderer/status-bar";
import { useWebReferences } from "./web-reader-references";
import "./web-page.css";
import { couldNot } from "../../../apps/key-office/apps/key/src/shared/plain-error";

/** The reader's own keys (handled here, shown in its hover texts by the shared formatter). */
export const READING_KEYS = "Mod+Shift+r";
export const FIND_KEYS = "Mod+f";

/** A palette entry's id (the swatches come from the workspace's palette, `usePalette`). */
type Color = string;
/** Key's colours on the page: document content, the same in both themes (as the PDF reader's).
 *  A colour of the person's own is set on its mark. */
export const PAGE_RGB: Record<string, string> = { orange: "255 185 60", green: "94 210 129", blue: "80 158 255", pink: "244 104 172", purple: "164 110 244" };

/** The web reader's annotation: org.key.annotations' `Annotation`, on quoted text. */
export type WebAnnotation = Annotation<WebAnchor, Color> & {
  documentId: string;
  text: string;
  color: Color;
  anchor: WebAnchor;
  createdAt: string;
  updatedAt: string;
};

const SNAPSHOT_CSP = "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline' data:; form-action 'none'";
const MARK = "key-hl";

/** The saved HTML made safe to show again, whatever it holds: no scripts, frames, plugins,
 * handlers, refreshes or base URL, and the no-network policy first in its head. */
export function sanitizeSnapshot(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, noscript, iframe, frame, frameset, object, embed, applet, portal, base, meta[http-equiv], link").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith("on") || (/^(href|src|action|formaction|xlink:href)$/.test(n) && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
    }
  });
  const snapshot = doc.querySelector('meta[name="key-snapshot"]');
  let info: { url?: string; capturedAt?: string } = {};
  try {
    info = JSON.parse(snapshot?.getAttribute("content") ?? "{}");
  } catch {
    /* an older or foreign file */
  }
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = SNAPSHOT_CSP;
  doc.head.prepend(csp);
  return { html: `<!doctype html>\n${doc.documentElement.outerHTML}`, info };
}

const pageStyle = () =>
  `mark.${MARK}{color:inherit;background:rgb(var(--key-hl) / .36);border-radius:2px;padding:0;margin:0;cursor:pointer;box-decoration-break:clone;-webkit-box-decoration-break:clone;transition:background .12s}` +
  Object.entries(PAGE_RGB).map(([c, rgb]) => `mark.${MARK}[data-color="${c}"]{--key-hl:${rgb}}`).join("") +
  `mark.${MARK}[data-comment]{box-shadow:inset 0 -2px rgb(var(--key-hl) / .95)}` +
  `mark.${MARK}[data-kind]{background:none;text-decoration-thickness:2px;text-decoration-color:rgb(var(--key-hl) / .95)}` +
  `mark.${MARK}[data-kind="underline"]{text-decoration-line:underline;text-underline-offset:3px}` +
  `mark.${MARK}[data-kind="strike"]{text-decoration-line:line-through}` +
  `mark.${MARK}[data-kind][data-active]{background:rgb(var(--key-hl) / .18)}` +
  `mark.${MARK}[data-active]{background:rgb(var(--key-hl) / .6)}` +
  `mark.${MARK}.key-flash{animation:key-flash 1.6s ease-out}` +
  `mark.key-passage{color:inherit;background:rgb(255 185 60 / .45);border-radius:2px;animation:key-flash 2.4s ease-out forwards}` +
  `mark.key-passage-kept{animation:key-flash 2.4s ease-out}` +
  `@keyframes key-flash{0%,30%{background:rgb(var(--key-hl, 255 185 60) / .85)}}` +
  `::highlight(key-find){background-color:rgb(255 185 60 / .38)}::highlight(key-find-active){background-color:rgb(255 150 30 / .8)}` +
  `::selection{background:rgb(80 158 255 / .35)}`;

type Context =
  | { kind: "selection"; rect: DOMRect; anchor: WebAnchor; text: string }
  | { kind: "annotation"; rect: DOMRect; id: string };
type Draft = { id?: string; anchor?: WebAnchor; text: string; comment: string; color: Color; rect: DOMRect };

const formatDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const host = (url?: string) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};

type PanelTab = "details" | "highlights" | "references";

/** The reader's text, checked against the host's (FNV-1a over UTF-16 units, web_reflow.rs). */
const fingerprint = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return { length: text.length, hash: h };
};

/** The page's text offset at the top of the frame's view. */
function topOffset(d: Document) {
  const w = d.defaultView;
  if (!w || w.scrollY < 4) return 0;
  const index = textIndex(d.body);
  const caret = (x: number, y: number) => (d as unknown as { caretRangeFromPoint?(x: number, y: number): Range | null }).caretRangeFromPoint?.(x, y);
  for (const y of [12, 48, 96, 160, 240])
    for (const x of [w.innerWidth / 2, w.innerWidth / 3, (w.innerWidth * 2) / 3, 48]) {
      const range = caret(x, y);
      if (range?.startContainer.nodeType === 3) {
        const at = offsetOf(index, range.startContainer, range.startOffset);
        if (at >= 0) return at;
      }
    }
  return 0;
}

/** The frame shows nothing readable (a page hidden until its scripts ran, which a saved copy
 *  never runs). */
function looksBlank(d: Document) {
  const view = d.defaultView;
  if (!view || !d.body) return true;
  const hidden = (el: Element) => {
    const s = view.getComputedStyle(el);
    return s.display === "none" || s.visibility === "hidden" || Number(s.opacity) < 0.05;
  };
  return hidden(d.documentElement) || hidden(d.body) || d.body.innerText.trim().length < 40;
}

/** Another plugin's pages in this reader (org.key.epub's books, through `org.key.web.pageReader`):
 *  its HTML in place of the saved page's, the anchor its highlights keep, reading mode's calls
 *  and its contents. Highlights are placed on the page by their text selectors, as a saved
 *  page's are; the plugin adds its own fields (an EPUB CFI) when one is made. */
export interface ReaderBook {
  /** The page to show; made safe again here as a saved page is. */
  load(): Promise<{ html: string }>;
  /** What the bar shows it as. */
  label: string;
  icon: IconName;
  subtitle?: string;
  /** The anchor kind its highlights are stored as. */
  anchorKind: string;
  /** A new highlight's anchor as the plugin keeps it, from the reader's text anchor. */
  anchor(anchor: WebAnchor): Promise<WebAnchor>;
  /** Reading mode's calls (a saved page's are `web.reflow.*`). */
  reflow: {
    document(offset?: number): Promise<ReadingReply>;
    resource(resource: number): Promise<string>;
    locate(selection: { item: unknown; part: unknown; start: number; end: number }): Promise<{ certain: boolean; start?: number; end?: number; exact?: string; prefix?: string; suffix?: string }>;
    project(ranges: { start: number; end: number }[]): Promise<Stretch[][]>;
  };
}

interface WebPageReaderProps {
  invoke: Invoke;
  workspaceId: string;
  sourceId: string;
  viewId?: string;
  /** What the panel docked beside the reader in its tab shows (see WebReaderPanel). */
  panelTab?: PanelTab;
  /** Actions the host adds to the selection menu, after Cite (ReadingMode.tsx ReaderSelectionAction). */
  selectionActions?: ReaderSelectionAction[];
  /** Another plugin's pages, shown in place of a saved web page. */
  book?: ReaderBook;
}

/** No reading mode while org.key.pdf (which draws it) is off. */
const NO_TYPOGRAPHY: [Typography, (next: Typography) => void] = [undefined as unknown as Typography, () => {}];

/** A saved web page. Reading mode is org.key.pdf's (`org.key.pdf.reading`): the reader is drawn
 *  again when it is turned on or off, so its hooks stay the same while it is shown. */
export function WebPageReader(props: WebPageReaderProps) {
  const pdf = useSeam<PdfReading>("org.key.pdf.reading");
  return <WebPageReaderBody key={pdf ? "reading" : "plain"} {...props} pdf={pdf} />;
}

function WebPageReaderBody({
  invoke,
  workspaceId,
  sourceId,
  viewId,
  panelTab,
  selectionActions,
  book,
  pdf,
}: WebPageReaderProps & { pdf: PdfReading | undefined }) {
  const anchorKind = book?.anchorKind ?? "web";
  const palette = usePalette(workspaceId);
  const spokenName = (color: string) => spokenColor(palette.entries.find((e) => e.id === paletteId(color)), color);
  const [markKind, setMarkKind] = useMarkKind();
  // R9: a highlight's idea menu and promoted mark (org.key.ideas), while that plugin is on.
  const ideas = useIdeas();
  const promoted = usePromotedIdeas(workspaceId, sourceId);
  const [ideaMenu, setIdeaMenu] = useState<{ id: string; anchor: DOMRect }>();
  const [source, setSource] = useState<Source | null>(null);
  const [page, setPage] = useState<{ html: string; info: { url?: string; capturedAt?: string } } | null>(null);
  const [error, setError] = useState("");
  const [annotations, setAnnotations] = useState<WebAnnotation[]>([]);
  const [context, setContext] = useState<Context | null>(null);
  // Features' entries on any text selection (text/selection: Look up, plugins' actions).
  const textMenu = useTextSelectionMenu(useMemo(() => (context?.kind === "selection" && context.text.trim() ? { text: context.text, surface: "web" as const, anchor: context.anchor } : null), [context]));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const [order, setOrder] = useState<Map<string, number>>(new Map());
  const navigationRoot = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardPreferences();
  const keyboardRef = useRef(keyboard); keyboardRef.current = keyboard;
  const frameKeyboard = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => frameKeyboard.current?.(), []);
  const frame = useRef<HTMLIFrameElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const latest = useRef(annotations);
  latest.current = annotations;

  // Reading mode (ReadingMode.tsx): the article as reflowed text over the saved page, which
  // stays loaded underneath (its text index is what highlights are anchored to).
  const readingRef = useRef<ReadingModeHandle>(null);
  const [reading, setReading] = useState<{ offset: number } | null>(null);
  const [readingState, setReadingState] = useState<ReadingModeState>();
  const [typography, setTypography] = pdf ? pdf.useTypography() : NO_TYPOGRAPHY;
  const [popover, setPopover] = useState<{ kind: "type" | "contents"; anchor: HTMLElement }>();
  const [notice, setNotice] = useState("");
  const [preference, setPreference] = useState<boolean>();
  const [pendingFocus, setPendingFocus] = useState<WebFocus>();
  const readingOn = useRef(false);
  readingOn.current = !!reading;
  const docRef = useRef<Document | null>(null);
  const hostText = useRef<{ length: number; hash: number } | undefined>(undefined);
  const pictures = useRef(new Map<number, Promise<string>>());
  useEffect(() => {
    pictures.current = new Map();
    void (pdf ? pdf.opensInReadingMode("web") : Promise.resolve(false)).then((on) => {
      setPreference(on);
      if (on) setReading((r) => r ?? { offset: 0 });
    });
  }, [sourceId]);
  const say = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((m) => (m === message ? "" : m)), 6500);
  }, []);

  useEffect(() => {
    let live = true;
    setError("");
    void Promise.all([
      invoke<Source | null>("store_source", { id: sourceId }, workspaceId),
      book ? book.load() : webAction<{ html: string }>("web.page.html", workspaceId, { id: sourceId }),
    ])
      .then(([s, file]) => {
        if (!live) return;
        setSource(s);
        setPage(sanitizeSnapshot(file.html));
      })
      .catch((e) => live && setError(String(e).replace(/^Error: /, "")));
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, sourceId, book]);
  const loadAnnotations = useCallback(
    () =>
      invoke<WebAnnotation[]>("library_annotations", { hash: sourceId }, workspaceId)
        .then((list) => setAnnotations(list.filter((a) => a?.anchor?.kind === anchorKind)))
        .catch(() => undefined),
    [invoke, workspaceId, sourceId, anchorKind],
  );
  useEffect(() => {
    void loadAnnotations();
    return bridge().on("annotations-changed", () => void loadAnnotations());
  }, [loadAnnotations]);
  useEffect(() => {
    if (source && viewId) void shellUi.title(viewId, source.title || "Web page", source.siteIcon ? iconUrl(source.siteIcon, 16) : undefined);
  }, [source?.title, source?.siteIcon?.hash, viewId]);

  const save = useCallback(
    async (upserts: WebAnnotation[], deleted: string[] = []) => {
      // A new highlight in another plugin's pages keeps that plugin's anchor.
      if (book) {
        try {
          upserts = await Promise.all(upserts.map(async (u) => (u.anchor?.kind === "web" ? { ...u, anchor: await book.anchor(u.anchor) } : u)));
        } catch (e) {
          toast(couldNot("place the highlight", e));
          return;
        }
      }
      setAnnotations((list) => [...list.filter((a) => !deleted.includes(a.id) && !upserts.some((u) => u.id === a.id)), ...upserts]);
      try {
        await invoke("library_apply_annotations", { hash: sourceId, upserts, deleted }, workspaceId);
      } catch (e) {
        toast(`${couldNot("save the highlight", e)} It is shown again as it was saved.`);
        void loadAnnotations();
      }
    },
    [invoke, workspaceId, sourceId, loadAnnotations, book],
  );

  /** A rectangle in the frame, in the reader body's coordinates. */
  const toBody = useCallback((rect: DOMRect) => {
    const f = frame.current!.getBoundingClientRect();
    const b = body.current!.getBoundingClientRect();
    return new DOMRect(rect.left + f.left - b.left, rect.top + f.top - b.top, rect.width, rect.height);
  }, []);
  const marksOf = (d: Document, id: string) => [...d.querySelectorAll<HTMLElement>(`mark.${MARK}[data-annotation="${CSS.escape(id)}"]`)];

  // Highlights drawn into the page: all marks taken out and put back after every change.
  useEffect(() => {
    if (!doc) return;
    unwrap(doc.querySelectorAll(`mark.${MARK}`));
    const index = textIndex(doc.body);
    const placed = new Map<string, number>();
    const located = annotations
      .map((a) => ({ a, at: locate(index, a.anchor, a.text) }))
      .filter((x): x is { a: WebAnnotation; at: { start: number; end: number } } => !!x.at)
      .sort((x, y) => y.at.start - x.at.start);
    // From the end backwards, so earlier offsets stay valid as text nodes split.
    for (const { a, at } of located) {
      placed.set(a.id, at.start);
      wrapRange(textIndex(doc.body), at.start, at.end, () => {
        const mark = doc.createElement("mark");
        mark.className = MARK;
        mark.dataset.annotation = a.id;
        mark.dataset.color = a.color;
        mark.style.setProperty("--key-hl", colorRgb(a.color));
        if (markKindOf(a) !== "highlight") mark.dataset.kind = markKindOf(a);
        if (a.comment) mark.dataset.comment = "";
        return mark;
      });
    }
    setOrder(placed);
    const byIdNow = new Map(annotations.map((a) => [a.id, a]));
    return drawHighlightMarkers(
      doc,
      MARK,
      PAGE_RGB,
      (id, rect) => {
        setDraft(null);
        setContext({ kind: "annotation", id, rect: toBody(rect) });
      },
      {
        describe: (id) => {
          const a = byIdNow.get(id);
          return a ? annotationPhrase({ ...a, start: 0, end: a.text.length }, { text: a.text }, spokenName) : "Highlight";
        },
        ring: getComputedStyle(document.documentElement).getPropertyValue("--kx-accent").trim(),
      },
    );
  }, [doc, annotations, toBody, palette.version]);
  useEffect(() => {
    if (!doc) return;
    doc.querySelectorAll(`mark.${MARK}[data-active]`).forEach((m) => m.removeAttribute("data-active"));
    if (context?.kind === "annotation") marksOf(doc, context.id).forEach((m) => m.setAttribute("data-active", ""));
  }, [doc, context, annotations]);

  const flash = useCallback((d: Document, id: string) => {
    const marks = marksOf(d, id);
    if (!marks.length) return false;
    marks[0].scrollIntoView({ block: "center", behavior: "smooth" });
    for (const m of marks) {
      m.classList.remove("key-flash");
      void m.offsetWidth;
      m.classList.add("key-flash");
    }
    return true;
  }, []);
  /** Goes to a highlight, or to a quoted passage and lights it up for a moment (a search
   *  hit's stays lit until the page is clicked). */
  const lit = useRef<Element[]>([]);
  const goTo = useCallback(
    (d: Document, focus: { annotationId?: string; text?: string; fallback?: string[]; keep?: boolean; target?: string }) => {
      setContext(null);
      setDraft(null);
      unwrap(lit.current);
      lit.current = [];
      if (focus.annotationId && flash(d, focus.annotationId)) return;
      const index = textIndex(d.body);
      let at: { start: number; end: number } | undefined;
      for (const text of [focus.text, ...(focus.fallback ?? [])]) {
        if (text && (at = locate(index, undefined, text))) break;
      }
      // A place on the page by its element (a book's chapter or contents entry).
      const target = !at && focus.target ? d.getElementById(focus.target) : null;
      if (target) return void target.scrollIntoView({ block: "start", behavior: "smooth" });
      if (!at) return focus.text || focus.fallback?.length ? toast("That passage is not on the saved page") : undefined;
      const marks = wrapRange(index, at.start, at.end, () => {
        const m = d.createElement("mark");
        m.className = focus.keep ? "key-passage key-passage-kept" : "key-passage";
        return m;
      });
      marks[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (!focus.keep) return void setTimeout(() => unwrap(marks), 2600);
      lit.current = marks;
      d.addEventListener(
        "pointerdown",
        () => {
          if (lit.current !== marks) return;
          unwrap(marks);
          lit.current = [];
        },
        { once: true },
      );
    },
    [flash],
  );
  useEffect(() => {
    // Which view opens decides where the passage shows: wait for it.
    if (!doc || preference === undefined) return;
    const take = () => {
      const focus = takeWebFocus(sourceId);
      if (!focus) return;
      if (readingOn.current) setPendingFocus(focus);
      // After the highlights are drawn.
      else setTimeout(() => goTo(doc, focus), 60);
    };
    take();
    const listener = (event: Event) => (event as CustomEvent).detail === sourceId && take();
    window.addEventListener(WEB_FOCUS_EVENT, listener);
    return () => window.removeEventListener(WEB_FOCUS_EVENT, listener);
  }, [doc, sourceId, goTo, preference]);

  // The frame's document: selection, clicks on highlights and links, scrolling.
  const onLoad = () => {
    const d = frame.current?.contentDocument;
    if (!d?.body) return;
    const style = d.createElement("style");
    style.textContent = pageStyle();
    d.head.append(style);
    const selected = () => {
      const selection = d.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
      const range = selection.getRangeAt(0);
      const anchor = describeRange(textIndex(d.body), range);
      if (!anchor) return false;
      const rect = range.getBoundingClientRect();
      const text = (anchor.selectors[0] as { exact: string }).exact;
      setDraft(null);
      setContext({ kind: "selection", rect: toBody(rect), anchor, text });
      return true;
    };
    d.addEventListener("mouseup", () => setTimeout(() => selected(), 0));
    d.addEventListener("keyup", (e) => e.shiftKey && selected());
    d.addEventListener("keydown", (e) => {
      // The reader.s shortcuts work with the focus in the page.
      if (e.metaKey && !e.altKey && ((e.shiftKey && e.key.toLowerCase() === "r") || (!e.shiftKey && e.key.toLowerCase() === "f"))) {
        e.preventDefault();
        window.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, metaKey: true, shiftKey: e.shiftKey }));
        return;
      }
      if (e.key === "Escape") {
        d.getSelection()?.removeAllRanges();
        setContext(null);
        setDraft(null);
      }
    });
    d.addEventListener(
      "click",
      (e) => {
        const target = e.target as Element;
        const link = target.closest?.("a[href]") as HTMLAnchorElement | null;
        const mark = target.closest?.(`mark.${MARK}`) as HTMLElement | null;
        if (d.getSelection()?.isCollapsed === false) {
          if (link) e.preventDefault();
          return;
        }
        if (mark) {
          e.preventDefault();
          setDraft(null);
          setContext({ kind: "annotation", id: mark.dataset.annotation!, rect: toBody(mark.getBoundingClientRect()) });
          return;
        }
        if (link) {
          e.preventDefault();
          const href = link.getAttribute("href") ?? "";
          const here = (u: string) => u.split("#")[0];
          const hash = href.split("#")[1];
          // A link within the page scrolls there; any other opens live in a browser tab.
          if (hash && (href.startsWith("#") || here(href) === here(page?.info.url ?? source?.url ?? ""))) d.getElementById(decodeURIComponent(hash))?.scrollIntoView({ behavior: "smooth" });
          else if (/^https?:/i.test(href)) window.open(href, "_blank");
          return;
        }
        setContext(null);
      },
      true,
    );
    d.addEventListener("submit", (e) => e.preventDefault(), true);
    let following = 0;
    d.addEventListener(
      "scroll",
      () => {
        if (following) return;
        following = requestAnimationFrame(() => {
          following = 0;
          follow.current(d);
        });
      },
      { passive: true },
    );
    docRef.current = d;
    setDoc(d);
    // The page shows nothing as saved: its article in reading mode instead.
    if (looksBlank(d)) setReading((r) => r ?? { offset: 0 });
  };

  const byId = useMemo(() => new Map(annotations.map((a) => [a.id, a])), [annotations]);
  // The toolbar or card follows its passage while it scrolls and closes once it is out of view.
  const follow = useRef((_: Document) => {});
  follow.current = (d: Document) => {
    if (!context) return;
    const range = context.kind === "selection" ? (d.getSelection()?.rangeCount ? d.getSelection()!.getRangeAt(0) : null) : null;
    const rect = context.kind === "selection" ? range?.getBoundingClientRect() : marksOf(d, context.id)[0]?.getBoundingClientRect();
    if (!rect || !inFrameView(d, rect)) return setContext(null);
    setContext({ ...context, rect: toBody(rect) });
  };
  const usage = useMemo(() => {
    const a = context?.kind === "annotation" ? annotations.find((x) => x.id === context.id) : undefined;
    if (!a) return undefined;
    return () =>
      highlightUsage(invoke, workspaceId, sourceId, a).then((uses) =>
        uses.map((use) => ({
          ...use,
          open: () => (use.kind === "note" ? void openNoteAt(workspaceId, use.id, a.text, use.title) : openItemAt({ kind: use.kind as "canvas", id: use.id }, "tab", use.title, workspaceId, invoke)),
        })),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context?.kind === "annotation" ? context.id : "", invoke, workspaceId, sourceId]);
  const active = context?.kind === "annotation" ? byId.get(context.id) : undefined;
  const contextText = context?.kind === "selection" ? context.text : (active?.text ?? "");
  const clearSelection = () => doc?.getSelection()?.removeAllRanges();

  const highlight = (color: Color, comment?: string) => {
    const now = new Date().toISOString();
    if (context?.kind === "selection") {
      const created: WebAnnotation = { id: crypto.randomUUID(), documentId: sourceId, kind: markKind, text: context.text, color, anchor: context.anchor, createdAt: now, updatedAt: now, ...(comment ? { comment } : {}) };
      void save([created]);
      announce(`${spokenName(color)} ${markKind === "strike" ? "strikethrough" : markKind} added${comment ? " with a comment" : ""}`);
      clearSelection();
      setContext(null);
      return created;
    }
    if (active) {
      void save([{ ...active, color, kind: markKindOf(active), updatedAt: now }]);
      setContext({ ...context!, kind: "annotation", id: active.id } as Context);
    }
    return active;
  };
  const copy = async () => {
    await navigator.clipboard.writeText(contextText.trim());
    toast("Copied");
  };
  const cite = async (text = contextText, color: Color | undefined = active?.color) => {
    if (!source || !text.trim()) return;
    const authors = (source.creators ?? []).map((c) => c.family || c.literal || c.given || "").filter(Boolean);
    const attribution = sourceId ? await quoteAttribution(workspaceId, sourceId).then((a) => a.text).catch(() => undefined) : undefined;
    await writeQuoteClipboard({
      v: 1,
      attribution,
      text,
      workspaceId,
      sourceId,
      documentHash: source.fileHash ?? sourceId,
      page: -1,
      rects: [],
      color,
      citation: { authors: authors.length ? authors : [source.containerTitle || host(source.url)].filter(Boolean), year: source.year ?? undefined, title: source.title },
    });
    toast("Quote copied: paste it into a note");
  };
  const openComment = () => {
    if (!context) return;
    const rect = context.rect;
    if (context.kind === "selection") setDraft({ anchor: context.anchor, text: context.text, comment: "", color: "orange", rect });
    else if (active) setDraft({ id: active.id, text: active.text, comment: active.comment ?? "", color: active.color, rect });
    setContext(null);
  };
  // `written`: the comment editor's Markdown at ⌘↩, ahead of its paused onChange.
  const saveDraft = (written?: string) => {
    if (!draft) return;
    const now = new Date().toISOString();
    const comment = (written ?? draft.comment).trim();
    if (draft.id) {
      const a = byId.get(draft.id);
      if (a) void save([{ ...a, comment: comment || undefined, updatedAt: now }]);
    } else if (draft.anchor) {
      void save([{ id: crypto.randomUUID(), documentId: sourceId, text: draft.text, color: draft.color, anchor: draft.anchor, createdAt: now, updatedAt: now, ...(comment ? { comment } : {}) }]);
      announce(`${spokenName(draft.color)} highlight added${comment ? " with a comment" : ""}`);
      clearSelection();
    }
    setDraft(null);
  };
  const remove = (id: string) => {
    void save([], [id]);
    announce("Annotation removed");
    setContext(null);
  };
  const url = page?.info.url || source?.url || "";
  const captured = (source?.properties?.webSnapshot as { capturedAt?: string } | undefined)?.capturedAt ?? page?.info.capturedAt;
  const place = (rect: DOMRect, width: number, height: number) => {
    const b = body.current?.getBoundingClientRect();
    const maxX = (b?.width ?? 800) - width - 12;
    const left = Math.max(12, Math.min(maxX, rect.left + rect.width / 2 - width / 2));
    const below = rect.bottom + 10;
    const top = below + height < (b?.height ?? 600) ? below : Math.max(8, rect.top - height - 10);
    return { left, top };
  };

  // The panel beside the page in its tab: details, highlights, references (as a PDF's).
  const showPanel = (tab: PanelTab) => {
    if (viewId) void shellUi.webPanel(viewId, tab);
  };
  useStatusItems(viewId, book ? [] : webPanelStatusItems(panelTab), (id) => showPanel(id as PanelTab));
  const citationCard = useWebReferences({
    doc,
    frame,
    source,
    invoke,
    workspaceId,
    sourceId,
    onFlash: (el) => void (el as HTMLElement).animate?.([{ backgroundColor: "rgb(255 185 60 / 0.45)" }, { backgroundColor: "transparent" }], { duration: 1800, easing: "ease-out" }),
  });

  // Reading mode's side of the page: the document (opened where the page was), its pictures
  // from the page's own copies, and a selection made a highlight at its place on the page.
  const startOffset = reading?.offset ?? 0;
  const startRef = useRef(startOffset);
  startRef.current = startOffset;
  const saveRef = useRef(save);
  saveRef.current = save;
  const citeRef = useRef(cite);
  citeRef.current = cite;
  /** Page offsets as reading mode's stretches. */
  const project = useCallback(
    (ranges: { start: number; end: number }[]) => (book ? book.reflow.project(ranges) : webAction<Stretch[][]>("web.reflow.project", workspaceId, { id: sourceId, ranges })),
    [book, workspaceId, sourceId],
  );
  /** Goes to an element of the page (a link within it), in either view. */
  const showTargetRef = useRef((_: string) => {});
  showTargetRef.current = (target: string) => {
    const d = docRef.current;
    if (!d) return;
    if (readingOn.current) setPendingFocus({ sourceId, target });
    else goTo(d, { target });
  };
  const backend = useMemo<WebReadingBackend>(
    () => ({
      load: (first) =>
        (book ? book.reflow.document(first ? startRef.current : undefined) : webAction<ReadingReply>("web.reflow.document", workspaceId, { id: sourceId, ...(first ? { offset: startRef.current } : {}) })).then((reply) => {
          hostText.current = reply.text;
          return reply;
        }),
      resource: (n) => {
        let found = pictures.current.get(n);
        if (!found) {
          found = book ? book.reflow.resource(n) : webAction<{ src: string }>("web.reflow.resource", workspaceId, { id: sourceId, resource: n }).then((r) => r.src);
          pictures.current.set(n, found);
        }
        return found;
      },
      highlight: async (selection: ReadingSelection, color, comment, kind = storedMarkKind()) => {
        const d = docRef.current;
        if (!d?.body) return null;
        const index = textIndex(d.body);
        // The host's text must be the reader's, or no place it gives is certain.
        const mine = fingerprint(index.text);
        if (!hostText.current || hostText.current.length !== mine.length || hostText.current.hash !== mine.hash) return null;
        const place = { item: selection.item, part: selection.part, start: selection.start, end: selection.end };
        const found = book
          ? await book.reflow.locate(place)
          : await webAction<{ certain: boolean; start?: number; end?: number; exact?: string; prefix?: string; suffix?: string }>("web.reflow.locate", workspaceId, { id: sourceId, ...place });
        if (!found.certain || found.start == null || found.end == null || !found.exact || index.text.slice(found.start, found.end) !== found.exact) return null;
        const now = new Date().toISOString();
        const anchor: WebAnchor = {
          version: 1,
          kind: "web",
          selectors: [
            { type: "TextQuoteSelector", exact: found.exact, prefix: found.prefix ?? "", suffix: found.suffix ?? "" },
            { type: "TextPositionSelector", start: found.start, end: found.end },
          ],
        };
        const created: WebAnnotation = { id: crypto.randomUUID(), documentId: sourceId, kind, text: selection.text, color: color as Color, anchor, createdAt: now, updatedAt: now, ...(comment?.trim() ? { comment: comment.trim() } : {}) };
        await saveRef.current([created]);
        return created.id;
      },
      updateAnnotation: async (id, patch) => {
        const a = latest.current.find((x) => x.id === id);
        if (!a) return;
        const comment = patch.comment === undefined ? a.comment : patch.comment.trim() || undefined;
        await saveRef.current([{ ...a, ...(patch.color ? { color: patch.color as Color } : {}), ...(patch.kind ? { kind: patch.kind } : {}), comment, updatedAt: new Date().toISOString() }]);
      },
      removeAnnotation: (id) => saveRef.current([], [id]),
      cite: (selection) => citeRef.current(selection.text, undefined),
      copy: async (selection) => {
        await navigator.clipboard.writeText(selection.text);
        toast("Copied");
      },
      // As a link in the saved page: Key's browser, in a tab; a link within the page goes there.
      openLink: (href) => (href.startsWith("#") ? showTargetRef.current(decodeURIComponent(href.slice(1))) : void window.open(href, "_blank")),
    }),
    [invoke, workspaceId, sourceId, book],
  );

  /** Scrolls the saved page so that text offset `offset` is at the top. */
  const scrollPageTo = useCallback((offset: number) => {
    const d = docRef.current;
    const w = d?.defaultView;
    if (!d?.body || !w) return;
    const range = rangeFor(textIndex(d.body), offset, offset + 1);
    const rect = range?.getBoundingClientRect();
    if (rect) w.scrollTo({ top: Math.max(0, rect.top + w.scrollY - 56), behavior: "instant" as ScrollBehavior });
  }, []);
  const enterReading = useCallback(() => {
    setContext(null);
    setDraft(null);
    setPopover(undefined);
    setReading({ offset: docRef.current ? topOffset(docRef.current) : 0 });
  }, []);
  const exitReading = useCallback(
    (place?: { page: number; top?: number; quote?: string; offset?: number } | null) => {
      const at: { quote?: string; offset?: number } | null = place ?? readingRef.current?.place() ?? null;
      setReading(null);
      setReadingState(undefined);
      setPopover(undefined);
      readingRef.current?.setQuery("");
      if (!at) return;
      requestAnimationFrame(() => {
        const d = docRef.current;
        if (at.quote && d) goTo(d, { text: at.quote });
        else if (at.offset != null) scrollPageTo(at.offset);
      });
    },
    [goTo, scrollPageTo],
  );
  // The user switching views: remembered for saved pages (Key Settings › General › Reading).
  const toggleReading = useCallback(() => {
    if (!pdf) return;
    void pdf?.rememberReadingMode("web", !reading);
    if (reading) exitReading();
    else enterReading();
  }, [reading, enterReading, exitReading, pdf]);

  // A passage asked for while reading (a search hit, a highlight in the panel): shown in the
  // text once it is there; text reading mode leaves out is shown on the saved page instead.
  useEffect(() => {
    const d = docRef.current;
    if (!pendingFocus || !reading || !readingState?.ready || !d?.body) return;
    const focus = pendingFocus;
    setPendingFocus(undefined);
    const index = textIndex(d.body);
    let at: { start: number; end: number } | undefined;
    const annotation = focus.annotationId ? latest.current.find((a) => a.id === focus.annotationId) : undefined;
    if (annotation) at = locate(index, annotation.anchor, annotation.text);
    for (const text of [focus.text, ...(focus.fallback ?? [])]) {
      if (at) break;
      if (text) at = locate(index, undefined, text);
    }
    // A place by its element: reading mode scrolls to the item it is in.
    const target = !at && focus.target ? d.getElementById(focus.target) : null;
    if (target) {
      const offset = offsetOf(index, target, 0);
      void project([{ start: offset, end: offset + 1 }])
        .then(([stretches]) => (stretches?.length ? readingRef.current?.scrollToItem(stretches[0].item) : undefined))
        .catch(() => undefined);
      return;
    }
    if (!at) return void toast("That passage is not on the saved page");
    const range = at;
    void project([range])
      .then(([stretches]) => {
        if (stretches?.length && readingRef.current?.showPassage(stretches, focus.keep)) return;
        exitReading(null);
        setTimeout(() => goTo(d, focus), 120);
      })
      .catch(() => goTo(d, focus));
  }, [pendingFocus, reading, readingState?.ready, invoke, sourceId, workspaceId, exitReading, goTo, project]);

  // Find, in either view: in reading mode its text; on the saved page the frame's own.
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [pageFind, setPageFind] = useState({ count: 0, index: 0 });
  const pageMatches = useRef<Range[]>([]);
  const findInput = useRef<HTMLInputElement>(null);
  const showPageMatch = useCallback((index: number) => {
    const d = docRef.current;
    const registry = (d?.defaultView as unknown as { CSS?: { highlights?: Map<string, unknown> } } | null)?.CSS?.highlights;
    const HighlightCtor = (d?.defaultView as unknown as { Highlight?: new (...ranges: Range[]) => unknown } | null)?.Highlight;
    const ranges = pageMatches.current;
    if (!registry || !HighlightCtor) return;
    registry.set("key-find", new HighlightCtor(...ranges));
    registry.set("key-find-active", new HighlightCtor(...(ranges[index] ? [ranges[index]] : [])));
    const rect = ranges[index]?.getBoundingClientRect();
    const w = d?.defaultView;
    if (rect && w && (rect.top < 60 || rect.bottom > w.innerHeight - 40)) w.scrollBy({ top: rect.top - w.innerHeight / 3 });
    setPageFind({ count: ranges.length, index });
  }, []);
  const findOnPage = useCallback(
    (text: string) => {
      const d = docRef.current;
      pageMatches.current = [];
      const q = text.trim().toLocaleLowerCase();
      if (d?.body && q.length >= 2) {
        const index = textIndex(d.body);
        const hay = index.text.toLocaleLowerCase().replace(/ /g, " ");
        for (let at = hay.indexOf(q); at >= 0 && pageMatches.current.length < 5000; at = hay.indexOf(q, at + q.length)) {
          const range = rangeFor(index, at, at + q.length);
          if (range && range.getClientRects().length) pageMatches.current.push(range);
        }
      }
      showPageMatch(0);
    },
    [showPageMatch],
  );
  const runFind = (text: string) => {
    setQuery(text);
    if (reading) readingRef.current?.setQuery(text);
    else findOnPage(text);
  };
  const stepFind = (direction: number) => {
    if (reading) return readingRef.current?.step(direction);
    const n = pageMatches.current.length;
    if (n) showPageMatch((pageFind.index + direction + n) % n);
  };
  const closeFind = () => {
    setFinding(false);
    setQuery("");
    readingRef.current?.setQuery("");
    findOnPage("");
  };
  // The find moves with the view.
  useEffect(() => {
    if (!finding || !query) return;
    if (reading) {
      findOnPage("");
      const timer = setTimeout(() => readingRef.current?.setQuery(query), 50);
      return () => clearTimeout(timer);
    }
    findOnPage(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading, readingState?.ready]);

  // Shift-Cmd-R as Safari's Reader; Cmd-F finds.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const platform = currentPlatform();
      if (matchesBinding(READING_KEYS, event, platform)) {
        event.preventDefault();
        toggleReading();
      } else if (matchesBinding(FIND_KEYS, event, platform)) {
        event.preventDefault();
        setFinding(true);
        requestAnimationFrame(() => findInput.current?.select());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleReading]);

  const navigation = readerNavigation(() => navigationRoot.current?.querySelector<HTMLElement>("[data-reading-scroll]") ?? frame.current?.contentDocument?.scrollingElement as HTMLElement | null, () => {
    setFinding(true); requestAnimationFrame(() => findInput.current?.focus());
  });
  useNavigation(navigationRoot, navigation);
  // The saved page has a separate document, so it needs its own input listener.
  const navigationRef = useRef(navigation); navigationRef.current = navigation;
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    frameKeyboard.current?.();
    const offAdapter = registerNavigation(doc.body, { perform: intent => navigationRef.current.perform(intent) });
    const offKeys = installVim(doc, () => keyboardRef.current.vim, id => window.dispatchEvent(new CustomEvent("key:command", { detail: id })));
    frameKeyboard.current = () => { offKeys(); offAdapter(); };
    return () => { frameKeyboard.current?.(); frameKeyboard.current = undefined; };
  });
  if (error) return <div className="kx-web-reader"><p className="kx-web-reader-error">{error}</p></div>;
  return (
    <div ref={navigationRoot} className="kx-web-reader">
      <header className="kx-web-reader-bar">
        <Icon name={book?.icon ?? "globe"} size={13} className="kx-web-reader-kind" />
        <div className="kx-web-reader-title">
          <strong title={source?.title}>{source?.title || book?.label || "Web page"}</strong>
          {book ? (
            <span>{book.subtitle ?? book.label}</span>
          ) : (
            <span>
              {host(url)}
              {captured && <> · Saved {formatDate(captured)}</>}
            </span>
          )}
        </div>
        <span className="kx-spacer" />
        {/* The title gives way first, then the tools drop into the More menu (Find and the
            panels stay). */}
        <OverflowToolbar label="Page tools" className="kx-web-reader-tools">
          {reading && (
            <OverflowItem id="type" priority={4} label="Text options…" icon={<Icon name="typography" size={13} />}>
              <button
                type="button"
                className="kx-icon-button"
                aria-label="Text options"
                title="Text size, font, line width and spacing"
                aria-pressed={popover?.kind === "type"}
                onClick={(event) => setPopover(popover?.kind === "type" ? undefined : { kind: "type", anchor: event.currentTarget })}
              >
                <Icon name="typography" size={14} />
              </button>
            </OverflowItem>
          )}
          {reading && (
            <OverflowItem id="contents" priority={3} label="Contents…" icon={<Icon name="list" size={13} />}>
              <button
                type="button"
                className="kx-icon-button kx-web-reader-count"
                aria-label="Contents"
                title="Headings of this page"
                aria-pressed={popover?.kind === "contents"}
                disabled={!readingState?.ready}
                onClick={(event) => setPopover(popover?.kind === "contents" ? undefined : { kind: "contents", anchor: event.currentTarget })}
              >
                <Icon name="list" size={14} />
                {readingState?.outline.length ? <span>{readingState.outline.length}</span> : null}
              </button>
            </OverflowItem>
          )}
          {pdf && <OverflowItem id="reading" priority={2} label={reading ? "Back to the saved page" : "Reading mode"} icon={<Icon name="readingMode" size={13} />}>
            <button type="button" className="kx-icon-button" aria-label="Reading mode" title={withKeys(reading ? "Back to the saved page" : "Reading mode: the article as text", READING_KEYS)} aria-pressed={!!reading} onClick={toggleReading}>
              <Icon name="readingMode" size={14} />
            </button>
          </OverflowItem>}
          <OverflowItem id="find" priority={0} label="Find">
            <button
              type="button"
              className="kx-icon-button"
              aria-label="Find"
              title={withKeys("Find on this page", FIND_KEYS)}
              aria-pressed={finding}
              onClick={() => {
                if (finding) closeFind();
                else {
                  setFinding(true);
                  requestAnimationFrame(() => findInput.current?.focus());
                }
              }}
            >
              <Icon name="search" size={14} />
            </button>
          </OverflowItem>
          {url && !book && (
            <OverflowItem id="live" priority={1} collapse="icon" label="Open the live page" icon={<Icon name="external" size={13} />} className="kx-web-reader-live">
              <button type="button" className="kx-web-reader-action" title={`Open the live page: ${url}`} onClick={() => window.open(url, "_blank")}>
                <Icon name="external" size={13} />
                <span data-ovf-label>Live page</span>
              </button>
            </OverflowItem>
          )}
          {!book && <OverflowItem id="panels" priority={0} label="Panels">
            <button type="button" className="kx-icon-button" title="Details and notes" aria-label="Details and notes" aria-pressed={panelTab === "details"} data-active={panelTab === "details" || undefined} onClick={() => showPanel("details")}>
              <Icon name="info" size={14} filled={panelTab === "details"} />
            </button>
            <button type="button" className="kx-icon-button" title={panelTab ? "Hide the panel" : "Show highlights"} aria-label="Highlights" aria-pressed={panelTab === "highlights"} data-active={panelTab === "highlights" || undefined} onClick={() => showPanel(panelTab ? panelTab : "highlights")}>
              <Icon name="panelRight" size={14} filled={!!panelTab} />
            </button>
          </OverflowItem>}
        </OverflowToolbar>
      </header>
      <div className="kx-web-reader-body" ref={body}>
        <div className="kx-web-reader-page">
          {page && (
            <iframe
              ref={frame}
              title={source?.title || (book ? book.label : "Saved web page")}
              sandbox="allow-same-origin"
              referrerPolicy="no-referrer"
              srcDoc={page.html}
              onLoad={onLoad}
            />
          )}
        </div>
        {reading && pdf && (
          <pdf.ReadingMode
            ref={readingRef}
            workspaceId={workspaceId}
            web={backend}
            selectionActions={selectionActions}
            start={{ page: 0, fraction: 0 }}
            typography={typography}
            invoke={(command, args) => invoke(command, args as Record<string, unknown>, workspaceId)}
            onExit={exitReading}
            onState={setReadingState}
            onNotice={say}
            onUnreadable={(reason) => {
              exitReading(null);
              say(`Reading mode is not available for this page. ${reason}`);
            }}
          />
        )}
        {reading && pdf && popover?.kind === "type" && <pdf.TypographyPopover original={book ? "book" : "web page"} anchor={popover.anchor} value={typography} onChange={setTypography} onClose={() => setPopover(undefined)} />}
        {reading && pdf && popover?.kind === "contents" && (
          <pdf.ContentsPopover original={book ? "book" : "web page"} anchor={popover.anchor} entries={readingState?.outline ?? []} onPick={(item) => readingRef.current?.scrollToItem(item)} onClose={() => setPopover(undefined)} />
        )}
        {finding && (
          <form
            className="kx-web-find"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              stepFind(1);
            }}
          >
            <Icon name="search" size={13} className="kx-web-find-icon" />
            <input
              ref={findInput}
              autoFocus
              spellCheck={false}
              aria-label="Find on page"
              placeholder={reading ? "Find in the article" : "Find on this page"}
              value={query}
              onChange={(event) => runFind(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  closeFind();
                }
              }}
            />
            <span role="status">
              {query.trim().length >= 2
                ? reading
                  ? `${readingState?.searchCount ? readingState.searchIndex + 1 : 0} of ${readingState?.searchCount ?? 0}`
                  : `${pageFind.count ? pageFind.index + 1 : 0} of ${pageFind.count}`
                : ""}
            </span>
            <button type="button" className="kx-icon-button" aria-label="Previous match" title="Previous match" onClick={() => stepFind(-1)}>
              <Icon name="chevronUp" size={13} />
            </button>
            <button type="submit" className="kx-icon-button" aria-label="Next match" title="Next match">
              <Icon name="chevronDown" size={13} />
            </button>
            <button type="button" className="kx-icon-button" aria-label="Close find" title="Close" onClick={closeFind}>
              <Icon name="close" size={13} />
            </button>
          </form>
        )}
        {notice && (
          <div className="kx-web-notice" role="alert">
            {notice}
          </div>
        )}
        {citationCard}
        {context && !draft && active && (
          <HighlightInfo
            className="kx-web-highlight-info"
            text={active.text}
            comment={active.comment}
            renderComment={(markdown) => <CommentNote markdown={markdown} workspaceId={workspaceId} fallback={() => <MarkdownContent markdown={markdown} />} />}
            color={active.color}
            colors={Object.fromEntries(palette.entries.map((entry) => [entry.id, colorRgb(entry.id)]))}
            createdAt={active.createdAt}
            updatedAt={active.updatedAt}
            usage={usage}
            style={{ position: "absolute", ...place(context.rect, 312, 260) }}
            onColor={(color) => highlight(color as Color)}
            kind={markKindOf(active)}
            onKind={(kind) => {
              setMarkKind(kind);
              void save([{ ...active, kind, updatedAt: new Date().toISOString() }]);
            }}
            onComment={openComment}
            onCopy={() => void copy()}
            onCite={() => void cite()}
            onIdea={ideas ? (anchor) => setIdeaMenu({ id: active.id, anchor: anchor.getBoundingClientRect() }) : undefined}
            promoted={promotedText(promoted.get(active.id))}
            onDelete={() => remove(active.id)}
          />
        )}
        {ideas && ideaMenu && <ideas.IdeaChooser workspaceId={workspaceId} annotationIds={[ideaMenu.id]} anchor={ideaMenu.anchor} onClose={() => setIdeaMenu(undefined)} />}
        <SelectionMenu
          open={!!context && !draft && !active}
          anchor={(() => {
            const b = body.current?.getBoundingClientRect();
            return context && b ? new DOMRect(context.rect.left + b.left, context.rect.top + b.top, context.rect.width, context.rect.height) : null;
          })()}
          area={() => body.current?.getBoundingClientRect()}
          className="kx-web-selection"
          label={context?.kind === "selection" ? "Text selection actions" : "Highlight actions"}
          passage={() => (context?.kind === "selection" ? { text: context.text, page: -1, rects: [] } : null)}
          actions={context?.kind === "selection" ? selectionActions : undefined}
          colors={palette.entries.map((entry) => ({ id: entry.id, label: `Highlight ${paletteLabel(entry)}`, rgb: colorRgb(entry.id), run: () => highlight(entry.id) }))}
          kind={{ value: markKind, onChange: setMarkKind }}
          tools={[
            { id: "copy", label: "Copy", icon: "copy", run: () => void copy() },
            { id: "cite", label: "Cite", title: "Copy as a quote with its source", icon: "cite", run: () => void cite() },
            { id: "comment", label: "Add comment", icon: "comment", run: openComment },
            ...contributedTools(textMenu, () => {
              clearSelection();
              setContext(null);
            }),
          ]}
          onDone={() => {
            clearSelection();
            setContext(null);
          }}
          onClose={() => {
            clearSelection();
            setContext(null);
          }}
        />
        {draft && (
          <form
            className="kx-web-comment"
            style={place(draft.rect, 320, 170)}
            onSubmit={(e) => {
              e.preventDefault();
              saveDraft();
            }}
          >
            <blockquote>{draft.text.replace(/\s+/g, " ").trim()}</blockquote>
            <CommentNoteEditor
              workspaceId={workspaceId}
              autoFocus
              value={draft.comment}
              onChange={(comment) => setDraft((current) => (current ? { ...current, comment } : current))}
              onSubmit={(markdown) => saveDraft(markdown)}
              onCancel={() => setDraft(null)}
              fallback={() => (
                <textarea
                  autoFocus
                  aria-label="Comment"
                  placeholder="Add a comment…"
                  value={draft.comment}
                  onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) saveDraft();
                    if (e.key === "Escape") setDraft(null);
                  }}
                />
              )}
            />
            <footer>
              <span className="kx-spacer" />
              <button type="button" className="kx-web-comment-cancel" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="kx-web-comment-save">
                Save
              </button>
            </footer>
          </form>
        )}
      </div>
    </div>
  );
}
