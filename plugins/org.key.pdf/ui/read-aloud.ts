// Read Aloud in the PDF reader and reading mode (Annotate › Read Aloud). The sentences, their
// languages and the speaking are Rust's (org.key.pdf read_aloud.rs over crates/key-speech); this
// gives it the PDF's text as reading mode has it (store_reflow_document: the stored layout
// analysis, without running headers and footers), follows the reading, and says where the
// sentence being read is: its rectangles on the page, or its stretch of reading mode's text.
import { useCallback, useEffect, useRef, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { ReadAloudSettings } from "../../../apps/key-office/apps/key/src/shared/reader-settings";
import type { ReaderMark } from "./reader/ui/SelectionMenu";

/** What Read Aloud reads of a reading-mode item. */
export interface ReadAloudItem {
  id: number;
  kind: string;
  text: string;
  /** UTF-16 ranges of the text that are citations. */
  citations?: [number, number][];
}
export interface ReadAloudSkip {
  headings?: boolean;
  footnotes?: boolean;
  lineNumbers?: boolean;
  citations?: boolean;
}
export interface ReadAloudSentence {
  item: number;
  start: number;
  end: number;
  text: string;
}
export interface ReadAloudStatus {
  state: "stopped" | "playing" | "paused";
  reader: string | null;
  index: number;
  count: number;
  rate: number;
  current: ReadAloudSentence | null;
  error: string | null;
}
export interface ReadAloudVoice {
  id: string;
  name: string;
  lang: string;
}

/** Reading mode's item as store_reflow_document sends it (the parts used here). */
export interface ReflowItem {
  id: number;
  kind: string;
  text: string;
  page: number;
  runs: { start: number; end: number; page: number; rects: number[][] }[];
  spans?: { start: number; end: number; kind: string }[];
}

export function readAloudItems(items: ReflowItem[]): ReadAloudItem[] {
  return items.map((item) => ({
    id: item.id,
    kind: item.kind,
    text: item.text,
    citations: (item.spans ?? []).filter((span) => span.kind === "cite").map((span) => [span.start, span.end] as [number, number]),
  }));
}

export function readAloudSkip(settings: ReadAloudSettings): ReadAloudSkip {
  return { headings: settings.skipHeadings, footnotes: settings.skipFootnotes, lineNumbers: settings.skipLineNumbers, citations: settings.skipCitations };
}

/** The first item on `page` or after it (reading starts at the top of the page in view). */
export function firstItemOn(items: ReflowItem[], page: number): number | undefined {
  return items.find((item) => item.page >= page || item.runs.some((run) => run.page >= page))?.id;
}

/** The sentence's marks on the page: the rectangles of the item's runs it covers, one mark per
 *  page it is on. Runs are lines (or parts of them), so the mark is the sentence's lines. */
export function sentenceMarks(item: ReflowItem | undefined, start: number, end: number): ReaderMark[] {
  if (!item) return [];
  const byPage = new Map<number, number[][]>();
  for (const run of item.runs) {
    if (run.end <= start || run.start >= end || !run.rects.length) continue;
    byPage.set(run.page, [...(byPage.get(run.page) ?? []), ...run.rects]);
  }
  return [...byPage].map(([page, rects]) => ({ id: `read-aloud:${page}`, page, rects, text: item.text.slice(start, end), tone: "accent", label: "" }));
}

/** Why there is nothing to read yet, from store_reflow_document's status. */
function unreadable(status: string): string {
  if (status === "running") return "Read Aloud can start once this PDF's text has been analysed: it is being analysed now";
  if (status === "unsupported") return "Read Aloud reads PDFs in the library";
  return "Read Aloud needs this PDF's text analysed first: open reading mode to analyse it";
}

/** Read Aloud for one reader (`reader`, the PDF's view): start, follow and control a reading. */
export function useReadAloud({
  workspaceId,
  reader,
  hash,
  settings,
  invoke,
}: {
  workspaceId?: string;
  reader: string;
  hash?: string;
  settings: ReadAloudSettings;
  invoke?: <T>(command: string, args?: unknown) => Promise<T>;
}) {
  const [status, setStatus] = useState<ReadAloudStatus | null>(null);
  // The player bar: open from a start until it is closed (it stays after the last sentence).
  const [open, setOpen] = useState(false);
  const items = useRef<ReflowItem[] | null>(null);
  const available = !!workspaceId && !!hash && !!invoke;
  // The reading is this reader's while the player reads its sentences.
  const mine = status && status.reader === reader && status.count > 0 ? status : null;
  const live = mine && mine.state !== "stopped";

  const act = useCallback(
    async (next: Promise<ReadAloudStatus>) => {
      const value = await next;
      setStatus(value);
      return value;
    },
    [],
  );

  const start = useCallback(
    async (page: number) => {
      if (!workspaceId || !hash || !invoke) return;
      // The text is read afresh: a highlight or a new analysis may have changed it.
      const reply = await invoke<{ status: string; document?: { items: ReflowItem[] } }>("store_reflow_document", { hash });
      if (reply.status !== "ready" || !reply.document) throw Error(unreadable(reply.status));
      items.current = reply.document.items;
      setOpen(true);
      const from = firstItemOn(reply.document.items, page);
      return act(
        libraryAction("pdf.readAloud.start", {
          workspaceId,
          reader,
          items: readAloudItems(reply.document.items),
          skip: readAloudSkip(settings),
          from: from == null ? null : { item: from, offset: 0 },
          rate: settings.rate,
          voice: settings.voice || null,
          command: settings.command || null,
        }),
      );
    },
    [act, hash, invoke, reader, settings, workspaceId],
  );

  const control = useCallback(
    (action: "playPause" | "next" | "previous" | "stop" | "rate", rate?: number) => {
      if (!workspaceId) return Promise.resolve(undefined);
      return act(libraryAction("pdf.readAloud.control", { workspaceId, action, rate: rate ?? null }));
    },
    [act, workspaceId],
  );

  const close = useCallback(() => {
    setOpen(false);
    return control("stop");
  }, [control]);

  // Follow the reading while it is this reader's: the sentence moves on by itself.
  useEffect(() => {
    if (!live || !workspaceId) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void libraryAction("pdf.readAloud.status", { workspaceId })
        .then((value) => !stopped && setStatus(value))
        .catch(() => {});
    }, 250);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [live, workspaceId]);

  // A reader closing (or showing another PDF) stops its reading.
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(
    () => () => {
      if (liveRef.current && workspaceId) void libraryAction("pdf.readAloud.control", { workspaceId, action: "stop" }).catch(() => {});
    },
    [hash, workspaceId],
  );

  const sentence = mine?.state !== "stopped" ? mine?.current ?? null : null;
  const item = sentence ? items.current?.find((candidate) => candidate.id === sentence.item) : undefined;
  return { available, open: open && !!mine, status: mine, live: !!live, start, control, close, sentence, item };
}
