// The presentation editor in a document tab. Until @key/pptx-ui's PptxEditor lands, this is a
// small stand-in with the same props and controller shape: it opens the deck in key-office-host's
// PPTX engine, shows a rail of slide thumbnails and the current slide (`render.thumb`), and edits
// the current slide's title (`slide.setTitle`), so a deck's tab flows (open, autosave, links,
// search hits, residency, recovery) work and can be tested. Swap the export for PptxEditor then.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { EngineClient, HostIntegration } from "@key/docx-ui";

/** What the editor opens: as DocxOpen. */
export type DeckOpen = { path: string } | { bytes: Uint8Array; name: string } | { recovered: string } | { attach: number } | { new: true };

type Size = { w: number; h: number };
/** A slide as the host lists it (`slides.list`, the open answer, patches whose slides changed). */
export type DeckSlide = { id?: number | string; key?: string; index: number; title?: string; hidden?: boolean; thumbRev?: number };
type Patch = { doc: number; rev: number; dirty: boolean; pages?: Size[]; changedPages?: number[]; slides?: DeckSlide[] };
type Opened = { doc: number; title?: string; path?: string | null; pages?: Size[]; slides?: DeckSlide[]; patch?: Patch };

export interface DeckState {
  doc: number;
  rev: number;
  dirty: boolean;
  title: string;
  pages: Size[];
  slides: DeckSlide[];
  /** The slide shown (0-based). */
  current: number;
}

export interface DeckController {
  readonly state: DeckState;
  readonly client: EngineClient;
  onPatch(listener: (patch: Patch) => void): () => void;
  focus(): void;
  /** Shows a slide: by index (0-based) or by its id (`slide:<key>` anchors' key). Answers whether it is there. */
  revealSlide(target: number | { slideId: string }): Promise<boolean>;
  /** Runs an engine or host command on the deck; its patch is applied. */
  run(id: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface DeckEditorProps {
  client: EngineClient;
  host?: HostIntegration;
  open: DeckOpen;
  onReady?(editor: DeckController): void;
  onError?(message: string): void;
  className?: string;
  suspended?: boolean;
}

/** The engine's calls, untyped (EngineClient's names are the DOCX protocol's). */
const call = async (client: EngineClient, command: string, args: Record<string, unknown>) =>
  (await client.call(command as never, args as never)) as unknown as { result: unknown; binary?: Uint8Array };

const RAIL_WIDTH = 168;

export function DeckEditor({ client, host, open, onReady, onError, className, suspended }: DeckEditorProps) {
  const [state, setState] = useState<DeckState | null>(null);
  const live = useRef<DeckState | null>(null);
  const listeners = useMemo(() => new Set<(patch: Patch) => void>(), []);
  const root = useRef<HTMLDivElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const commit = (next: DeckState) => {
    live.current = next;
    setState(next);
  };
  /** Bumped per slide when it must be drawn again. */
  const [drawn, setDrawn] = useState<Record<number, number>>({});

  const apply = (patch: Patch | undefined) => {
    const now = live.current;
    if (!patch || !now || patch.doc !== now.doc) return;
    const pages = patch.pages ?? now.pages;
    const slides = patch.slides ?? (pages.length === now.slides.length ? now.slides : pages.map((_, index) => ({ index })));
    const next = { ...now, rev: patch.rev, dirty: patch.dirty, pages, slides, current: Math.min(now.current, Math.max(0, pages.length - 1)) };
    commit(next);
    // Slides whose pixels changed draw again (all of them when the list moved).
    const changed = patch.changedPages ?? pages.map((_, i) => i);
    if (changed.length) setDrawn((d) => Object.fromEntries([...Object.entries(d), ...changed.map((i) => [i, (d[i] ?? 0) + 1])]));
    host?.onStatus?.({ dirty: next.dirty, title: next.title });
    for (const listener of listeners) listener(patch);
  };

  // ── Opening ──────────────────────────────────────────────────────────────
  useEffect(() => {
    let gone = false;
    let doc: number | undefined;
    const request: [string, Record<string, unknown>, Uint8Array?] =
      "path" in open
        ? ["doc.open", { path: open.path }]
        : "bytes" in open
          ? ["doc.openBytes", { name: open.name }, open.bytes]
          : "recovered" in open
            ? ["doc.openRecovered", { id: open.recovered, format: "pptx" }]
            : "attach" in open
              ? ["doc.attach", { doc: open.attach }]
              : ["doc.new", { format: "pptx" }];
    void (async () => {
      try {
        const { result } = await client.call(request[0] as never, request[1] as never, request[2]);
        const opened = result as unknown as Opened;
        doc = opened.doc;
        if (gone) return void call(client, "doc.close", { doc }).catch(() => undefined);
        let slides = opened.slides;
        if (!slides?.length && opened.pages?.length)
          slides = (await call(client, "slides.list", { doc }).then((r) => (r.result as { slides?: DeckSlide[] })?.slides).catch(() => undefined)) ?? undefined;
        const pages = opened.pages ?? opened.patch?.pages ?? [];
        // A host without slide lists: the titles from the deck's text (one section per slide).
        if (!slides?.length) {
          const text = await call(client, "query.text", { doc }).then((r) => r.result as { sections?: { heading?: string }[] }).catch(() => undefined);
          slides = pages.map((_, index) => ({ index, title: text?.sections?.[index]?.heading || undefined }));
        }
        const next: DeckState = {
          doc,
          rev: opened.patch?.rev ?? 0,
          dirty: opened.patch?.dirty ?? false,
          title: opened.title || "Untitled presentation",
          pages,
          slides: slides ?? pages.map((_, index) => ({ index })),
          current: 0,
        };
        commit(next);
        host?.onStatus?.({ dirty: next.dirty, title: next.title });
        onReady?.(controller);
      } catch (error) {
        if (!gone) onError?.(error instanceof Error ? error.message : String(error));
      }
    })();
    const off = client.onEvent((event) => {
      const e = event as unknown as { event?: string; patch?: Patch };
      if (e.event === "doc.patch") apply(e.patch);
    });
    return () => {
      gone = true;
      off();
      if (doc !== undefined) void call(client, "doc.close", { doc }).catch(() => undefined);
      live.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Put away (viewer residency): its tiles go in the host, its bitmaps here.
  useEffect(() => {
    const doc = live.current?.doc;
    if (suspended && doc !== undefined) void call(client, "render.release", { doc }).catch(() => undefined);
    if (!suspended) setDrawn((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v + 1])));
  }, [suspended, client]);

  const controller = useMemo<DeckController>(
    () => ({
      get state() {
        return live.current!;
      },
      client,
      onPatch(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      focus: () => root.current?.focus(),
      async revealSlide(target) {
        const now = live.current;
        if (!now) return false;
        let index = typeof target === "number" ? target : -1;
        if (typeof target !== "number") {
          const key = target.slideId;
          const listed = now.slides.find((s) => s.key === key || String(s.id) === key);
          if (listed) index = listed.index;
          else {
            const found = (await call(client, "doc.slideOf", { doc: now.doc, anchor: `slide:${key}` }).then((r) => r.result as { index?: number }).catch(() => undefined)) ?? undefined;
            // Old links and hosts without slide keys: `slide:<n>` is the n-th slide.
            index = typeof found?.index === "number" ? found.index : /^\d+$/.test(key) && Number(key) <= now.pages.length && !now.slides.some((s) => s.key) ? Number(key) - 1 : -1;
          }
        }
        if (index < 0 || index >= now.pages.length) return false;
        commit({ ...live.current!, current: index });
        return true;
      },
      async run(id, params = {}) {
        const doc = live.current?.doc;
        if (doc === undefined) throw Error("The presentation is not open");
        const { result } = await call(client, "cmd.run", { doc, id, params });
        apply((result as { patch?: Patch })?.patch);
        return (result as { result?: unknown; value?: unknown })?.result ?? (result as { value?: unknown })?.value;
      },
    }),
    [client], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (!state) return <div className={`kx-deck ${className ?? ""}`} aria-busy="true" />;
  const slide = state.slides[state.current];
  const setTitle = (text: string) => {
    const key = slide?.key;
    void controller.run("slide.setTitle", key ? { key, text } : { index: state.current, text }).catch((e) => host?.notify?.(String(e).replace(/^Error: /, ""), "error"));
  };
  return (
    <div className={`kx-deck ${className ?? ""}`} data-testid="kdk-deck" ref={root} tabIndex={-1}>
      <ol className="kx-deck-rail" aria-label="Slides">
        {state.pages.map((size, i) => (
          <li key={i}>
            <button
              type="button"
              className={i === state.current ? "is-current" : undefined}
              aria-current={i === state.current ? "true" : undefined}
              aria-label={`Slide ${i + 1}${state.slides[i]?.title ? `: ${state.slides[i]!.title}` : ""}`}
              onClick={() => commit({ ...live.current!, current: i })}
            >
              <span className="kx-deck-number">{i + 1}</span>
              <SlideImage client={client} doc={state.doc} page={i} size={size} width={RAIL_WIDTH - 40} version={drawn[i] ?? 0} suspended={suspended} />
            </button>
          </li>
        ))}
      </ol>
      <div className="kx-deck-stage">
        {state.pages[state.current] && (
          <>
            <StageSlide client={client} doc={state.doc} page={state.current} size={state.pages[state.current]!} version={drawn[state.current] ?? 0} suspended={suspended} />
            <label className="kx-deck-title">
              <span>Slide title</span>
              <input
                ref={titleInput}
                key={`${state.current}:${slide?.title ?? ""}`}
                defaultValue={slide?.title ?? ""}
                placeholder="Click to add title"
                onKeyDown={(e) => e.key === "Enter" && setTitle(e.currentTarget.value)}
                onBlur={(e) => e.currentTarget.value !== (slide?.title ?? "") && setTitle(e.currentTarget.value)}
              />
            </label>
          </>
        )}
        {!state.pages.length && <p className="kx-deck-empty">This presentation has no slides.</p>}
      </div>
    </div>
  );
}

/** The current slide, as large as the stage allows (a thumbnail at the stage's pixel size). */
function StageSlide(props: { client: EngineClient; doc: number; page: number; size: Size; version: number; suspended?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setWidth(Math.max(120, Math.min(el.clientWidth, (el.clientHeight * props.size.w) / Math.max(1, props.size.h))));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [props.size.w, props.size.h]);
  return (
    <div className="kx-deck-canvas" ref={box}>
      {width > 0 && <SlideImage {...props} width={Math.round(width)} prio="visible" />}
    </div>
  );
}

/** One slide drawn by the host (`render.thumb`), again when `version` moves; nothing while suspended. */
function SlideImage({ client, doc, page, size, width, version, suspended, prio = "background" }: { client: EngineClient; doc: number; page: number; size: Size; width: number; version: number; suspended?: boolean; prio?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = Math.round((width * size.h) / Math.max(1, size.w));
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (suspended) {
      el.width = el.height = 0;
      return;
    }
    const ctrl = new AbortController();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const maxW = Math.min(2048, Math.round(width * dpr));
    const maxH = Math.min(2048, Math.round(height * dpr));
    void client
      .call("render.thumb" as never, { doc, page, maxW, maxH, prio } as never, undefined, { signal: ctrl.signal })
      .then((reply) => {
        const { result, binary } = reply as unknown as { result: { w: number; h: number }; binary?: Uint8Array };
        if (ctrl.signal.aborted || !binary || !result?.w || !result?.h) return;
        el.width = result.w;
        el.height = result.h;
        el.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, result.w * result.h * 4), result.w, result.h), 0, 0);
        el.dataset.drawn = String(version);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [client, doc, page, width, height, version, suspended, prio]);
  return <canvas ref={canvas} className="kx-deck-slide" style={{ width, height }} aria-hidden="true" />;
}
