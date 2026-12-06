import { invoke } from '@tauri-apps/api/core';
import type { PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import type {
  NativeBounds,
  NativeCompanionSnapshot,
  NativeDocumentInfo,
  NativeSearchMatch,
  NativeTextPage,
  PaperPreprocessingResult,
  SemanticDocument,
} from '../engines/types';
import type { Annotation, InkAnchor, PdfTextAnchor, RegionAnchor } from '../../../../../apps/key-office/apps/key/src/renderer/annotations/annotation';
import { DEFAULT_COLOR, DEFAULT_PALETTE, paletteId } from '../../../../../apps/key-office/apps/key/src/renderer/annotations/palette';

/** A palette entry's id (org.key.annotations' palette, R4): Key's five or the person's own. */
export type HighlightColor = string;

export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = DEFAULT_COLOR;
/** Key's own entries; the readers' swatches come from the workspace's palette (`usePalette`). */
export const HIGHLIGHT_COLORS: readonly HighlightColor[] = DEFAULT_PALETTE.map(entry => entry.id);

export interface TextPosition {
  page: number;
  index: number;
}

export interface TextRange {
  start: TextPosition;
  end: TextPosition;
}

/** The PDF reader's annotation: org.key.annotations' `Annotation`, anchored on PDF text. */
export type ReaderAnnotation = Annotation<Omit<PdfTextAnchor, 'pages'> & { version: 1; pages: Array<{ page: number; bounds: NativeBounds[] }> }, HighlightColor> & {
  documentId: string;
  range: TextRange;
  text: string;
  color: HighlightColor;
  createdAt: string;
  updatedAt: string;
};

/** A personal bookmark (R6): a place on a page, by its page and how far down it is, with a name. */
export type ReaderBookmark = Annotation<RegionAnchor & { page: number }, HighlightColor> & {
  kind: 'bookmark';
  documentId: string;
  anchor: RegionAnchor & { page: number };
  /** The name it was given; none shows the page and the heading there. */
  title?: string;
  color: HighlightColor;
  createdAt: string;
  updatedAt: string;
};

/** A drawing on a page (R14): an area (`region`, a box as fractions of the page) or pen strokes
 *  (`ink`, points as fractions of the page, `width` a fraction of the page's width). */
export type ReaderShape = Annotation<(RegionAnchor & { page: number }) | (InkAnchor & { page: number }), HighlightColor> & {
  kind: 'region' | 'ink';
  documentId: string;
  anchor: (RegionAnchor & { page: number }) | (InkAnchor & { page: number });
  color: HighlightColor;
  createdAt: string;
  updatedAt: string;
};

/** What a document's stored annotations are to the PDF reader: marks on its text, bookmarks and
 *  drawings (other kinds are another reader's and stay as stored). */
export function splitAnnotations(stored: ReadonlyArray<ReaderAnnotation | ReaderBookmark | ReaderShape | Annotation>): { marks: ReaderAnnotation[]; bookmarks: ReaderBookmark[]; shapes: ReaderShape[] } {
  const marks: ReaderAnnotation[] = [];
  const bookmarks: ReaderBookmark[] = [];
  const shapes: ReaderShape[] = [];
  for (const a of stored) {
    const anchor = a.anchor as { page?: unknown; kind?: unknown; strokes?: unknown } | undefined;
    if (a.kind === 'bookmark') {
      if (typeof anchor?.page === 'number') bookmarks.push(a as ReaderBookmark);
    } else if (a.kind === 'region' || a.kind === 'ink') {
      if (typeof anchor?.page === 'number' && anchor.kind === a.kind && (a.kind === 'region' || Array.isArray(anchor.strokes))) shapes.push(a as ReaderShape);
    } else if ((a as ReaderAnnotation).range?.start && (a as ReaderAnnotation).range?.end && (!a.kind || ['highlight', 'underline', 'strike'].includes(a.kind))) {
      marks.push(a as ReaderAnnotation);
    }
  }
  bookmarks.sort((a, b) => a.anchor.page - b.anchor.page || a.anchor.y - b.anchor.y);
  return { marks, bookmarks, shapes };
}

const unit = (n: number) => Math.max(0, Math.min(1, n));
/** Pen strokes thinner than this many page widths are drawn at it. */
export const INK_WIDTH = 0.004;

/** A new area on `page` from two corners (fractions of the page, either order); null when it
 *  is too small to mean anything (a click). */
export function newRegion(documentId: string, page: number, from: [number, number], to: [number, number], color: HighlightColor): ReaderShape | null {
  const x = unit(Math.min(from[0], to[0]));
  const y = unit(Math.min(from[1], to[1]));
  const width = unit(Math.max(from[0], to[0])) - x;
  const height = unit(Math.max(from[1], to[1])) - y;
  if (width < 0.01 || height < 0.01) return null;
  const now = new Date().toISOString();
  return { id: annotationId(), kind: 'region', documentId, color, anchor: { kind: 'region', page, x, y, width, height }, createdAt: now, updatedAt: now };
}

/** Pen strokes as kept: points closer than `step` (a fraction of the page) to the last kept one
 *  are dropped, every point is on the page and rounded to 1/10000. */
export function simplifyStroke(points: ReadonlyArray<[number, number]>, step = 0.002): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const round = (n: number) => Math.round(unit(n) * 10000) / 10000;
  for (const [i, [x, y]] of points.entries()) {
    const last = out[out.length - 1];
    const point: [number, number] = [round(x), round(y)];
    if (last && i < points.length - 1 && Math.hypot(point[0] - last[0], point[1] - last[1]) < step) continue;
    if (last && last[0] === point[0] && last[1] === point[1]) continue;
    out.push(point);
  }
  return out;
}

/** A new pen drawing on `page`; null without a stroke. */
export function newInk(documentId: string, page: number, strokes: ReadonlyArray<ReadonlyArray<[number, number]>>, color: HighlightColor, width = INK_WIDTH): ReaderShape | null {
  const kept = strokes.map(points => simplifyStroke(points)).filter(points => points.length > 0);
  if (!kept.length) return null;
  const now = new Date().toISOString();
  return { id: annotationId(), kind: 'ink', documentId, color, anchor: { kind: 'ink', page, strokes: kept.map(points => ({ points, width })) }, createdAt: now, updatedAt: now };
}

/** The box a drawing covers on its page, as fractions of the page. */
export function shapeBox(shape: Pick<ReaderShape, 'anchor'>): { x: number; y: number; width: number; height: number } {
  const anchor = shape.anchor;
  if (anchor.kind === 'region') return { x: anchor.x, y: anchor.y, width: anchor.width, height: anchor.height };
  const xs = anchor.strokes.flatMap(s => s.points.map(p => p[0]));
  const ys = anchor.strokes.flatMap(s => s.points.map(p => p[1]));
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** What a bookmark without a name shows: its page and the outline heading it falls under. */
export function bookmarkPlace(bookmark: Pick<ReaderBookmark, 'anchor'>, toc?: ReadonlyArray<{ title: string; page: number; destinationY?: number }>): string {
  const { page, y } = bookmark.anchor;
  const heading = toc?.filter(e => e.page < page || (e.page === page && (e.destinationY ?? 0) <= y + 0.02)).at(-1)?.title?.trim();
  return heading ? `Page ${page + 1} · ${heading}` : `Page ${page + 1}`;
}

/** A new bookmark at `top` (a fraction down the page). */
export function newBookmark(documentId: string, page: number, top: number, title?: string): ReaderBookmark {
  const now = new Date().toISOString();
  const y = Math.max(0, Math.min(1, top));
  return {
    id: annotationId(),
    kind: 'bookmark',
    documentId,
    color: DEFAULT_HIGHLIGHT_COLOR,
    anchor: { kind: 'region', page, x: 0, y, width: 1, height: 0 },
    ...(title?.trim() ? { title: title.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export interface AnnotationCommentDraft {
  annotationId?: string;
  documentId: string;
  range: TextRange;
  text: string;
  comment: string;
  timestamp: string;
}

export interface ReaderSearchMatch extends NativeSearchMatch {
  id: string;
}

export interface PageHost {
  page: PDFPageProxy;
  getPage?: () => Promise<PDFPageProxy>;
  baseWidth: number;
  baseHeight: number;
  element: HTMLDivElement;
}

export interface SelectionSnapshot {
  range: TextRange;
  text: string;
  viewportRect: DOMRect;
}

// v2 deliberately discards the old PDF.js-indexed experiment annotations.
// Every range written under this key is anchored to the PDFium character
// sequence served by the native sidecar.
const ANNOTATION_STORAGE_KEY = 'key.pdfium-annotations.v2';
const LEGACY_ANNOTATION_STORAGE_KEY =
  'gpuipdf.tauri-experiment.pdfium-annotations.v2';
const disposableTextPages = new Map<string, Map<number, NativeTextPage>>();
const disposableDocumentReferences = new Map<string, number>();
const disposableNativeText = new Set<string>();

export const isTauri = () => '__TAURI_INTERNALS__' in window;

export function normalizeRange(first: TextPosition, second: TextPosition): TextRange {
  return first.page < second.page ||
    (first.page === second.page && first.index <= second.index)
    ? { start: first, end: second }
    : { start: second, end: first };
}

/** A highlight's range with one end moved to `to` (R7); dragged past the other end, the ends swap. */
export function resizedRange(range: TextRange, edge: 'start' | 'end', to: TextPosition): TextRange {
  return edge === 'start' ? normalizeRange(to, range.end) : normalizeRange(range.start, to);
}

export function sameRange(a: TextRange, b: TextRange) {
  return a.start.page === b.start.page && a.start.index === b.start.index && a.end.page === b.end.page && a.end.index === b.end.index;
}

export function loadReaderAnnotations(documentId: string): ReaderAnnotation[] {
  try {
    const stored = JSON.parse(
      localStorage.getItem(ANNOTATION_STORAGE_KEY) ??
        localStorage.getItem(LEGACY_ANNOTATION_STORAGE_KEY) ??
        '[]',
    );
    if (!Array.isArray(stored)) return [];
    return stored.flatMap(annotation => {
      if (
        annotation?.documentId !== documentId ||
        !annotation?.range?.start ||
        !annotation?.range?.end
      ) {
        return [];
      }
      const color = paletteId(typeof annotation.color === 'string' ? annotation.color : undefined);
      return [{ ...annotation, color } as ReaderAnnotation];
    });
  } catch {
    return [];
  }
}

const annotationWrites = new Map<string, Promise<void>>();

export async function loadCanonicalAnnotations(documentId: string): Promise<ReaderAnnotation[]> {
  if (!isTauri()) return loadReaderAnnotations(documentId);
  return invoke<ReaderAnnotation[]>('library_annotations', { hash: documentId });
}

export function saveCanonicalAnnotations(documentId: string, annotations: ReaderAnnotation[], deleted: string[] = []): Promise<void> {
  if (!isTauri()) { saveReaderAnnotations(documentId, annotations); return Promise.resolve(); }
  const previous = annotationWrites.get(documentId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => invoke<void>('library_apply_annotations', { hash: documentId, upserts: annotations, deleted }));
  annotationWrites.set(documentId, next);
  void next.finally(() => { if (annotationWrites.get(documentId) === next) annotationWrites.delete(documentId); }).catch(() => undefined);
  return next;
}

export function saveReaderAnnotations(
  documentId: string,
  annotations: ReaderAnnotation[],
) {
  let all: ReaderAnnotation[] = [];
  try {
    const stored = JSON.parse(
      localStorage.getItem(ANNOTATION_STORAGE_KEY) ??
        localStorage.getItem(LEGACY_ANNOTATION_STORAGE_KEY) ??
        '[]',
    );
    if (Array.isArray(stored)) all = stored;
  } catch {
    // Replace malformed experiment data with the validated current state.
  }
  localStorage.setItem(
    ANNOTATION_STORAGE_KEY,
    JSON.stringify([
      ...all.filter(annotation => annotation?.documentId !== documentId),
      ...annotations,
    ]),
  );
}

function nativeDocumentId(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export interface ManagedSource { hash: string; size: number; title: string }
const managedSources = new WeakMap<File, ManagedSource>();
export const managedSourceFor = (file: File) => managedSources.get(file);
export const registerManagedSource = (file: File, source: ManagedSource) => managedSources.set(file, source);

const sourceImports = new WeakMap<File, Promise<ManagedSource>>();
let activeImports = 0;
const importWaiters: Array<() => void> = [];
async function importManagedSource(file: File): Promise<ManagedSource> {
  const existing = managedSourceFor(file);
  if (existing) return existing;
  const pending = sourceImports.get(file);
  if (pending) return pending;
  const task = (async () => {
    if (activeImports >= 2) await new Promise<void>(resolve => importWaiters.push(resolve));
    else ++activeImports;
    let upload: string | undefined;
    try {
      upload = await invoke<string>('library_import_begin', { title: file.name, length: file.size });
      for (let offset = 0; offset < file.size; offset += 4 * 1024 * 1024) {
        const chunk = new Uint8Array(await file.slice(offset, offset + 4 * 1024 * 1024).arrayBuffer());
        await invoke('library_import_chunk', chunk, { headers: { 'x-key-import': upload, 'x-key-offset': String(offset) } });
      }
      const source = await invoke<ManagedSource>('library_import_finish', { id: upload });
      registerManagedSource(file, source);
      return source;
    } catch (error) {
      if (upload) await invoke('library_import_cancel', { id: upload }).catch(() => undefined);
      throw error;
    } finally {
      const next = importWaiters.shift();
      if (next) next(); else --activeImports;
    }
  })();
  sourceImports.set(file, task);
  try { return await task; } finally { sourceImports.delete(file); }
}

export async function openNativeCompanion(
  file: File,
  bytes?: Uint8Array,
  _includeText = true,
): Promise<{
  id: string;
  document?: NativeDocumentInfo;
  analysis?: PaperPreprocessingResult;
  semantic?: SemanticDocument;
}> {
  let id: string;
  let snapshot: NativeCompanionSnapshot;
  if (isTauri()) {
    const source = await importManagedSource(file);
    id = source.hash;
    snapshot = await invoke<NativeCompanionSnapshot>('begin_pdfjs_companion_managed', { hash: id });
  } else {
    // Outside the app: the content hash names the document; there is no companion.
    const data = bytes ?? new Uint8Array(await file.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer);
    return { id: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') };
  }
  const legacyId = nativeDocumentId(file);
  const legacy = loadReaderAnnotations(legacyId);
  if (legacy.length) await invoke('library_import_annotations', { hash: id, legacyId, annotations: legacy });
  snapshot.document.id = id;
  if (snapshot.analysis) snapshot.analysis.document.id = id;
  if (snapshot.hasNativeText) disposableNativeText.add(id);
  else disposableNativeText.delete(id);
  disposableDocumentReferences.set(
    id,
    (disposableDocumentReferences.get(id) ?? 0) + 1,
  );
  return {
    id,
    document: snapshot.document,
    analysis: snapshot.analysis,
    semantic: snapshot.semantic,
  };
}

export function watchNativeCompanion(
  documentId: string,
  listener: (snapshot: NativeCompanionSnapshot) => void,
) {
  if (!isTauri()) return () => undefined;
  let cancelled = false;
  let timer = 0;
  let revision = -1;
  let analysisRevision: number | undefined;
  let nativeHibernated = false;
  const poll = async () => {
    try {
      const snapshot = await invoke<NativeCompanionSnapshot>(
        'pdfjs_companion_snapshot',
        { id: documentId, afterAnalysisRevision: analysisRevision },
      );
      if (cancelled) return;
      analysisRevision = snapshot.analysisRevision;
      snapshot.document.id = documentId;
      if (snapshot.analysis) snapshot.analysis.document.id = documentId;
      if (snapshot.hasNativeText) {
        disposableNativeText.add(documentId);
        if (!nativeHibernated) {
          nativeHibernated = true;
          void invoke('native_hibernate', { id: documentId }).catch(
            () => undefined,
          );
        }
      }
      if (snapshot.revision !== revision) {
        revision = snapshot.revision;
        listener(snapshot);
      }
      if ((snapshot.stage === 'ready' || snapshot.stage === 'failed') && ['ready', 'indexed', 'failed', 'paused', 'no_text'].includes(snapshot.semanticStatus ?? 'pending')) return;
    } catch {
      if (cancelled) return;
    }
    timer = window.setTimeout(poll, 180);
  };
  void poll();
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

export async function closeNativeCompanion(documentId: string) {
  if (!isTauri()) return;
  const remaining = Math.max(
    0,
    (disposableDocumentReferences.get(documentId) ?? 1) - 1,
  );
  if (remaining === 0) {
    disposableDocumentReferences.delete(documentId);
    disposableTextPages.delete(documentId);
    disposableNativeText.delete(documentId);
    await Promise.all([
      invoke('release_disposable_document', { id: documentId }).catch(
        () => undefined,
      ),
      invoke('native_close', { id: documentId }).catch(() => undefined),
    ]);
  } else {
    disposableDocumentReferences.set(documentId, remaining);
  }
}

export function releaseNativeCompanionText(documentId: string) {
  disposableTextPages.delete(documentId);
}

export function hasNativeCompanionText(documentId: string) {
  return (
    disposableDocumentReferences.has(documentId) ||
    disposableNativeText.has(documentId) ||
    (disposableTextPages.get(documentId)?.size ?? 0) > 0
  );
}

function pdfJsTextPage(
  pageIndex: number,
  page: PDFPageProxy,
  items: TextItem[],
  styles: Record<string, { ascent?: number; descent?: number }>,
): NativeTextPage {
  const characters: NativeTextPage['characters'] = [];
  const viewport = page.getViewport({ scale: 1 });
  let text = '';
  for (const item of items) {
    if (!item.str) {
      if (item.hasEOL) { text += '\n'; characters.push({ value: '\n' }); }
      continue;
    }
    const [a, b, c, d, x, y] = item.transform;
    const baselineLength = Math.hypot(a, b) || 1;
    const upLength = Math.hypot(c, d) || baselineLength;
    const along = [a / baselineLength, b / baselineLength];
    const up = [c / upLength, d / upLength];
    const values = Array.from(item.str);
    const advance = Math.max(0, item.width) / Math.max(1, values.length);
    const style = styles[item.fontName];
    const ascent = style?.ascent ?? .8;
    const descent = style?.descent ?? -.2;
    // Compose the text axes with the viewport once per text item. The glyph
    // loop then needs only scalar arithmetic and its output bounds object.
    const [va, vb, vc, vd, ve, vf] = viewport.transform;
    const originX = va * x + vc * y + ve, originY = vb * x + vd * y + vf;
    const stepX = (va * along[0] + vc * along[1]) * advance;
    const stepY = (vb * along[0] + vd * along[1]) * advance;
    const upX = (va * up[0] + vc * up[1]) * upLength;
    const upY = (vb * up[0] + vd * up[1]) * upLength;
    const minUpX = Math.min(upX * descent, upX * ascent), maxUpX = Math.max(upX * descent, upX * ascent);
    const minUpY = Math.min(upY * descent, upY * ascent), maxUpY = Math.max(upY * descent, upY * ascent);
    for (let offset = 0; offset < values.length; offset += 1) {
      const startX = originX + stepX * offset, endX = startX + stepX;
      const startY = originY + stepY * offset, endY = startY + stepY;
      const bounds: NativeBounds = {
        left: (Math.min(startX, endX) + minUpX) / viewport.width,
        right: (Math.max(startX, endX) + maxUpX) / viewport.width,
        top: (Math.min(startY, endY) + minUpY) / viewport.height,
        bottom: (Math.max(startY, endY) + maxUpY) / viewport.height,
      };
      const value = values[offset]; text += value; characters.push({ value, bounds });
    }
    if (item.hasEOL) { text += '\n'; characters.push({ value: '\n' }); }
  }
  return { page: pageIndex, text, characters };
}

// Text recognised in a scanned PDF's pages (org.key.ocr, `pdf.ocr.text`), by document: a page
// PDFium and PDF.js find no text on reads as these characters, so it selects, finds and anchors
// highlights like any other. The page is drawn as it is.
const recognizedTextPages = new Map<string, Map<number, NativeTextPage>>();

/** The recognised pages of a document (replacing those it had). */
export function setRecognizedText(documentId: string, pages: ReadonlyArray<NativeTextPage>) {
  if (!pages.length) recognizedTextPages.delete(documentId);
  else recognizedTextPages.set(documentId, new Map(pages.map(page => [page.page, page])));
}

export function recognizedText(documentId: string): ReadonlyMap<number, NativeTextPage> | undefined {
  return recognizedTextPages.get(documentId);
}

const hasText = (page: NativeTextPage) => /\S/.test(page.text);

/** A page's text: its own, or what was recognised in it when it has none. */
export async function fetchTextPage(
  documentId: string,
  pageIndex: number,
  host: PageHost,
): Promise<NativeTextPage> {
  const recognized = recognizedTextPages.get(documentId)?.get(pageIndex);
  const own = await fetchOwnTextPage(documentId, pageIndex, host).catch(error => {
    if (recognized) return undefined;
    throw error;
  });
  return own && (hasText(own) || !recognized) ? own : recognized!;
}

async function fetchOwnTextPage(
  documentId: string,
  pageIndex: number,
  host: PageHost,
): Promise<NativeTextPage> {
  const disposable = disposableTextPages.get(documentId)?.get(pageIndex);
  if (disposable) return disposable;
  if (isTauri() && disposableNativeText.has(documentId)) {
    try {
      return await invoke<NativeTextPage>('disposable_text_page', {
        id: documentId,
        page: pageIndex,
      });
    } catch {
      // The local-analysis sidecar can become visible between the snapshot and
      // this request. The live PDFium companion remains the authoritative
      // fallback until the document closes.
    }
  }
  if (isTauri()) {
    try {
      return await invoke<NativeTextPage>('native_text', {
        id: documentId,
        page: pageIndex,
      });
    } catch {
      // Non-Tauri tests and a failed native bootstrap retain the PDF.js
      // fallback below so the document remains readable.
    }
  }
  const pdfPage = host.getPage ? await host.getPage() : host.page;
  const content = await pdfPage.getTextContent();
  return pdfJsTextPage(
    pageIndex,
    pdfPage,
    content.items.filter((item): item is TextItem => 'str' in item),
    content.styles,
  );
}

function inRange(page: number, index: number, range: TextRange) {
  return (
    (page > range.start.page ||
      (page === range.start.page && index >= range.start.index)) &&
    (page < range.end.page || (page === range.end.page && index <= range.end.index))
  );
}

export function textForRange(pages: Map<number, NativeTextPage>, range: TextRange) {
  let output = '';
  for (let page = range.start.page; page <= range.end.page; page += 1) {
    const text = pages.get(page);
    if (!text) continue;
    if (output) output += '\n\n';
    output += text.characters
      .filter((_, index) => inRange(page, index, range))
      .map(character => character.value)
      .join('');
  }
  return output;
}

export function boundsForRange(
  text: NativeTextPage,
  range: TextRange,
): NativeBounds[] {
  const glyphs = text.characters
    .map((character, index) => ({ character, index }))
    .filter(({ character, index }) => character.bounds && inRange(text.page, index, range))
    .map(({ character }) => character.bounds!);
  return harmonizeBounds(glyphs);
}

export function harmonizeBounds(bounds: NativeBounds[]): NativeBounds[] {
  const ordered = bounds
    .filter(
      bound =>
        Number.isFinite(bound.left) &&
        Number.isFinite(bound.right) &&
        Number.isFinite(bound.top) &&
        Number.isFinite(bound.bottom),
    )
    .sort((left, right) => left.top - right.top || left.left - right.left);
  const lines: NativeBounds[][] = [];
  for (const glyph of ordered) {
    const height = Math.max(0.001, glyph.bottom - glyph.top);
    const center = (glyph.top + glyph.bottom) / 2;
    const line = lines.find(candidate => {
      const candidateCenter =
        candidate.reduce(
          (total, item) => total + (item.top + item.bottom) / 2,
          0,
        ) / candidate.length;
      const candidateHeight =
        candidate.reduce(
          (total, item) => total + item.bottom - item.top,
          0,
        ) / candidate.length;
      return (
        Math.abs(candidateCenter - center) <=
        Math.max(height, candidateHeight) * 0.55
      );
    });
    if (line) line.push(glyph);
    else lines.push([glyph]);
  }

  const output: NativeBounds[] = [];
  for (const line of lines) {
    line.sort((left, right) => left.left - right.left);
    const tops = line.map(bound => bound.top).sort((a, b) => a - b);
    const bottoms = line.map(bound => bound.bottom).sort((a, b) => a - b);
    const top = tops[Math.floor(tops.length / 2)]!;
    const bottom = bottoms[Math.floor(bottoms.length / 2)]!;
    const height = Math.max(0.001, bottom - top);
    const widths = line
      .map(bound => bound.right - bound.left)
      .filter(width => width > 0)
      .sort((a, b) => a - b);
    const glyphWidth = widths[Math.floor(widths.length / 2)] ?? 0.006;
    const mergeGap = Math.max(0.01, glyphWidth * 2.4);
    for (const bound of line) {
      const previous = output.at(-1);
      if (
        previous &&
        Math.abs(previous.top - top) <= height * 0.2 &&
        bound.left <= previous.right + mergeGap
      ) {
        previous.right = Math.max(previous.right, bound.right);
      } else {
        const verticalPadding = height * 0.04;
        output.push({
          left: bound.left,
          right: bound.right,
          top: top - verticalPadding,
          bottom: bottom + verticalPadding,
        });
      }
    }
  }
  return output;
}

export function localMatches(
  pages: Map<number, NativeTextPage>,
  query: string,
): ReaderSearchMatch[] {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  const output: ReaderSearchMatch[] = [];
  for (const [page, text] of [...pages].sort(([a], [b]) => a - b)) {
    const haystack = text.characters.map(character => character.value).join('');
    const lowerToCharacter: number[] = [];
    const originalOffsets = [0];
    const lowerParts: string[] = [];
    text.characters.forEach((character, index) => {
      const part = character.value.toLocaleLowerCase();
      lowerParts.push(part);
      for (let n = 0; n < part.length; n += 1) lowerToCharacter.push(index);
      originalOffsets.push(originalOffsets[index] + character.value.length);
    });
    const lower = lowerParts.join('');
    let offset = 0;
    while (output.length < 20_000) {
      const match = lower.indexOf(needle, offset);
      if (match < 0) break;
      const start = lowerToCharacter[match];
      const end = lowerToCharacter[match + needle.length - 1];
      const range = normalizeRange({ page, index: start }, { page, index: end });
      output.push({
        id: `${page}:${start}:${end}`, page, start, end,
        preview: haystack.slice(Math.max(0, originalOffsets[start] - 42), Math.min(haystack.length, originalOffsets[end + 1] + 42)),
        bounds: boundsForRange(text, range),
      });
      offset = match + needle.length;
    }
  }
  return output;
}

/** A find a newer one replaced (the bridge's `$supersede`, or the engine stopping it). */
export function isSupersededFind(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /superseded|search was cancelled/i.test(message);
}

export async function searchReaderDocument(
  documentId: string,
  query: string,
  pages: Map<number, NativeTextPage>,
): Promise<ReaderSearchMatch[]> {
  const own = await searchOwnText(documentId, query, pages);
  const recognized = recognizedTextPages.get(documentId);
  if (!recognized?.size) return own;
  // The recognised pages' matches, where the page has no text of its own to match.
  const matched = new Set(own.map(match => match.page));
  const extra = localMatches(new Map([...recognized].filter(([page]) => !matched.has(page))), query);
  return [...own, ...extra].sort((a, b) => a.page - b.page || a.start - b.start);
}

async function searchOwnText(
  documentId: string,
  query: string,
  pages: Map<number, NativeTextPage>,
): Promise<ReaderSearchMatch[]> {
  const disposable = disposableTextPages.get(documentId);
  if (disposable?.size) return localMatches(disposable, query);
  if (isTauri() && disposableNativeText.has(documentId)) {
    try {
      const matches = await invoke<NativeSearchMatch[]>('disposable_search', {
        id: documentId,
        query,
      });
      return matches.map(match => ({
        ...match,
        bounds: harmonizeBounds(match.bounds),
        id: `${match.page}:${match.start}:${match.end}`,
      }));
    } catch {
      // Fall through to the live PDFium document while the sidecar is being
      // installed or if the staged cache was evicted.
    }
  }
  if (isTauri()) {
    try {
      // A newer query in the same document replaces this one: still waiting, it is dropped
      // (`$supersede`); running, the engine stops it between pages.
      const matches = await invoke<NativeSearchMatch[]>('native_search', {
        id: documentId,
        query,
        $supersede: `find:${documentId}`,
      });
      return matches.map(match => ({
        ...match,
        bounds: harmonizeBounds(match.bounds),
        id: `${match.page}:${match.start}:${match.end}`,
      }));
    } catch (error) {
      // Replaced by a newer query: its caller drops this answer, so no local search for it.
      if (isSupersededFind(error)) throw error;
      return localMatches(pages, query);
    }
  }
  return localMatches(pages, query);
}

export function annotationId() {
  return globalThis.crypto?.randomUUID?.() ?? `annotation-${Date.now()}-${Math.random()}`;
}

export function upsertAnnotationComment(
  annotations: ReaderAnnotation[],
  draft: AnnotationCommentDraft,
): ReaderAnnotation[] {
  const existing = draft.annotationId
    ? annotations.find(annotation => annotation.id === draft.annotationId)
    : annotations.find(
        annotation =>
          annotation.range.start.page === draft.range.start.page &&
          annotation.range.start.index === draft.range.start.index &&
          annotation.range.end.page === draft.range.end.page &&
          annotation.range.end.index === draft.range.end.index,
      );
  const updated: ReaderAnnotation = existing
    ? {
        ...existing,
        comment: draft.comment,
        updatedAt: draft.timestamp,
      }
    : {
        id: annotationId(),
        documentId: draft.documentId,
        range: draft.range,
        text: draft.text,
        color: DEFAULT_HIGHLIGHT_COLOR,
        comment: draft.comment,
        createdAt: draft.timestamp,
        updatedAt: draft.timestamp,
      };
  return [
    ...annotations.filter(annotation => annotation.id !== updated.id),
    updated,
  ];
}
