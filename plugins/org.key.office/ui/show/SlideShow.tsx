// A slide show's windows (main/slide-show.ts opens them at `index.html#view/show`, Office's `show` view): the audience's
// slides full screen, and the presenter view. The audience window owns the show (engine.ts) and
// tells the presenter view where it is; the presenter view sends it commands. Keys as in
// PowerPoint (and presentation clickers, which send Page Down / Page Up, arrows or B): next with
// → ↓ Space Return Page Down N or a click, back with ← ↑ Delete Page Up P, a slide number then
// Return goes there, Home and End the first and last, B or . a black screen, W or , a white one,
// L the laser pointer, Esc or - ends the show. A rehearsal times each slide.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { deckInfo, deckNotes, drawFrame, slideThumb, startShow, type DeckInfo, type Frame, type ShowEngine, type ShowStatus } from "./engine";
import { InlineIcon as Icon } from "@key/office-kit/icons";
import "./show.css";

type Init = { id: number; role: "audience" | "presenter"; doc: number; from: number; title: string; rehearse: boolean; presenter: boolean; testMode: boolean };
type Blank = null | "black" | "white";
/** What the audience window tells the presenter view. */
type StateMessage = { type: "state"; status: ShowStatus; blank: Blank; laser: { x: number; y: number } | null; effects: boolean; slideMs: number };
/** What the presenter view asks of the show. */
type Command =
  | { type: "command"; cmd: "next" | "prev" | "end" | "hello" }
  | { type: "command"; cmd: "goto"; slide: number }
  | { type: "command"; cmd: "blank"; blank: Blank }
  | { type: "command"; cmd: "laser"; at: { x: number; y: number } | null };
type Message = StateMessage | Command;

interface ShowBridge {
  init(): Promise<Init | null>;
  send(message: Message): void;
  end(result?: { slide?: number; timings?: { index: number; ms: number }[] }): Promise<void>;
  swap(): Promise<void>;
  on(callback: (message: unknown) => void): () => void;
}
const bridge = () => (window as unknown as { key: { show: ShowBridge } }).key.show;

export default function SlideShow() {
  const [init, setInit] = useState<Init | null | undefined>(undefined);
  useEffect(() => {
    document.documentElement.dataset.theme = "dark";
    void bridge()
      .init()
      .then(setInit, () => setInit(null));
  }, []);
  if (init === undefined) return <div className="kx-show" aria-busy="true" />;
  if (!init) return <div className="kx-show kx-show-gone">This slide show has ended.</div>;
  return init.role === "audience" ? <Audience init={init} /> : <Presenter init={init} />;
}

/** The keys a show answers, as commands (null: not the show's). */
function keyCommand(e: KeyboardEvent, typed: { digits: string }): Command | null {
  if (e.metaKey && e.key.toLowerCase() === "l") return { type: "command", cmd: "laser", at: null };
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (/^[0-9]$/.test(e.key)) {
    typed.digits = (typed.digits + e.key).slice(-4);
    return null;
  }
  if (e.key === "Enter" && typed.digits) {
    const n = Number(typed.digits);
    typed.digits = "";
    return { type: "command", cmd: "goto", slide: n - 1 };
  }
  typed.digits = "";
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
    case "PageDown":
    case " ":
    case "Enter":
    case "n":
    case "N":
      return { type: "command", cmd: "next" };
    case "ArrowLeft":
    case "ArrowUp":
    case "PageUp":
    case "Backspace":
    case "p":
    case "P":
      return { type: "command", cmd: "prev" };
    case "Home":
      return { type: "command", cmd: "goto", slide: -1 };
    case "End":
      return { type: "command", cmd: "goto", slide: -2 };
    case "b":
    case "B":
    case ".":
      return { type: "command", cmd: "blank", blank: "black" };
    case "w":
    case "W":
    case ",":
      return { type: "command", cmd: "blank", blank: "white" };
    case "l":
    case "L":
      return { type: "command", cmd: "laser", at: null };
    case "Escape":
    case "-":
      return { type: "command", cmd: "end" };
    default:
      return null;
  }
}

// ── The audience's window ────────────────────────────────────────────────────

function Audience({ init }: { init: Init }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<ShowStatus | null>(null);
  const [blank, setBlank] = useState<Blank>(null);
  const [laser, setLaser] = useState<{ x: number; y: number } | null>(null);
  const [laserOn, setLaserOn] = useState(false);
  const [error, setError] = useState("");
  const engine = useRef<ShowEngine | null>(null);
  const deck = useRef<DeckInfo | null>(null);
  /** Frames drawn so far (the smokes read it). */
  const drawn = useRef(0);
  /** The step or transition playing; a newer one stops it. */
  const playing = useRef(0);
  const advance = useRef(0);
  const busy = useRef(Promise.resolve());
  /** Each slide's time on screen (a rehearsal keeps them), and when the current one came. */
  const times = useRef(new Map<number, number>());
  const since = useRef(performance.now());
  const ended = useRef(false);

  const size = () => {
    const c = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    // The frame asked for is the slide's own shape inside the window.
    const d = deck.current;
    const fit = d ? Math.min(w / d.w, h / d.h) : 1;
    return d ? { w: Math.round(d.w * fit), h: Math.round(d.h * fit) } : { w, h };
  };
  const draw = useCallback(async (at?: { t?: number; transition?: number }) => {
    const e = engine.current;
    if (!e || !canvas.current) return;
    if (e.status.ended) {
      const ctx = canvas.current.getContext("2d");
      ctx?.clearRect(0, 0, canvas.current.width, canvas.current.height);
      return;
    }
    const { w, h } = size();
    const frame: Frame | null = await e.frame(w, h, at).catch(() => null);
    if (frame && canvas.current) {
      await drawFrame(canvas.current, frame);
      drawn.current++;
    }
  }, []);

  const tick = () => {
    const now = performance.now();
    const slide = engine.current?.status.slide;
    if (slide !== undefined && !engine.current?.status.ended) times.current.set(slide, (times.current.get(slide) ?? 0) + (now - since.current));
    since.current = now;
  };

  /** Plays what the show says now: the transition, then a step that runs by itself; then waits
   *  for its timing, if it has one. */
  const play = useCallback(
    async (s: ShowStatus) => {
      const run = ++playing.current;
      window.clearTimeout(advance.current);
      const live = () => run === playing.current;
      const animate = async (ms: number, frame: (p: number) => Promise<void>) => {
        const start = performance.now();
        for (;;) {
          const p = Math.min(1, (performance.now() - start) / Math.max(1, ms));
          await frame(p);
          if (p >= 1 || !live()) return;
          await new Promise((r) => requestAnimationFrame(r));
        }
      };
      if (s.transition && s.transition.durationMs > 0 && engine.current?.effects) await animate(s.transition.durationMs, (p) => draw({ transition: p }));
      else await draw();
      let now = s;
      // A step playing (after a click, or by itself once the slide came in) runs for its time,
      // then the host may chain the next one.
      while (live() && (now.action === "playStep" || (now.action === "slide" && now.playing)) && now.stepMs && engine.current?.effects) {
        const ms = now.stepMs;
        await animate(ms, (p) => draw({ t: (p * ms) / 1000 }));
        if (!live()) return;
        now = await engine.current.stepDone();
        setStatus({ ...now });
      }
      if (live() && now.advanceAfterMs !== undefined && !init.rehearse && !now.ended) advance.current = window.setTimeout(() => void act({ type: "command", cmd: "next" }), now.advanceAfterMs);
    },
    [draw], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const finish = useCallback(async () => {
    if (ended.current) return;
    ended.current = true;
    tick();
    playing.current++;
    window.clearTimeout(advance.current);
    const e = engine.current;
    const slide = e?.status.slide;
    await e?.end().catch(() => undefined);
    const timings = init.rehearse ? [...times.current].map(([index, ms]) => ({ index, ms: Math.round(ms) })) : undefined;
    await bridge().end({ ...(slide !== undefined ? { slide } : {}), ...(timings ? { timings } : {}) });
  }, [init.rehearse]); // eslint-disable-line react-hooks/exhaustive-deps

  /** One command, in order (keys pressed quickly don't overtake each other). */
  const act = useCallback(
    (c: Command) =>
      (busy.current = busy.current.then(async () => {
        const e = engine.current;
        if (!e || ended.current) return;
        if (c.cmd === "blank") return setBlank((b) => (b === c.blank ? null : c.blank));
        if (c.cmd === "laser") {
          if (c.at) setLaser(c.at);
          else setLaserOn((on) => !on);
          return;
        }
        // A presenter view that opened after the show started: it hears where the show is.
        if (c.cmd === "hello") return setStatus((s) => (s ? { ...s } : s));
        if (c.cmd === "end") return finish();
        // Any move takes the blank screen away first, as in PowerPoint.
        if (blankRef.current) {
          setBlank(null);
          if (c.cmd === "next" || c.cmd === "prev") return;
        }
        tick();
        let s: ShowStatus;
        if (c.cmd === "next") s = await e.next();
        else if (c.cmd === "prev") s = await e.prev();
        else if (c.cmd === "goto") {
          const order = e.status.order;
          const slide = c.slide === -1 ? order[0] : c.slide === -2 ? order[order.length - 1] : c.slide;
          s = await e.goto(slide);
        } else return;
        if (s.action === "exit") return finish();
        setStatus({ ...s });
        await play(s);
      })).catch((err) => setError(String((err as Error)?.message ?? err))),
    [play, finish],
  );
  const blankRef = useRef<Blank>(null);
  blankRef.current = blank;

  // The show starts.
  useEffect(() => {
    let live = true;
    (async () => {
      deck.current = await deckInfo(init.doc);
      const e = await startShow(init.doc, init.from, deck.current);
      if (!live) return void e.end();
      engine.current = e;
      since.current = performance.now();
      setStatus({ ...e.status });
      await play(e.status);
    })().catch((err) => setError(String((err as Error)?.message ?? err)));
    return () => {
      live = false;
    };
  }, [init.doc, init.from, play]);

  // Keys, clicks, the presenter view's commands.
  useEffect(() => {
    const typed = { digits: "" };
    const key = (e: KeyboardEvent) => {
      const c = keyCommand(e, typed);
      if (!c) return;
      e.preventDefault();
      void act(c);
    };
    const click = (e: MouseEvent) => {
      if (e.button !== 0) return;
      void act({ type: "command", cmd: engine.current?.status.ended ? "end" : "next" });
    };
    const context = (e: MouseEvent) => {
      e.preventDefault();
      void act({ type: "command", cmd: "prev" });
    };
    window.addEventListener("keydown", key);
    window.addEventListener("click", click);
    window.addEventListener("contextmenu", context);
    const off = bridge().on((m) => {
      const msg = m as Message;
      if (msg?.type === "command") void act(msg);
    });
    const resize = () => void draw();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("click", click);
      window.removeEventListener("contextmenu", context);
      window.removeEventListener("resize", resize);
      off();
    };
  }, [act, draw]);

  // The laser follows the pointer while it is on.
  useEffect(() => {
    if (!laserOn) return setLaser(null);
    const move = (e: PointerEvent) => setLaser({ x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight });
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, [laserOn]);

  // The presenter view hears where the show is.
  useEffect(() => {
    if (!status) return;
    bridge().send({ type: "state", status, blank, laser, effects: !!engine.current?.effects, slideMs: Math.round(performance.now() - since.current) });
  }, [status, blank, laser]);

  // Automated checks (scripts/smoke-pptx.cjs) read and drive the show.
  useEffect(() => {
    const page = window as unknown as { key?: { automation?: boolean }; __keyShow?: unknown };
    if (!page.key?.automation && !init.testMode) return;
    page.__keyShow = {
      state: () => ({ ...(engine.current?.status ?? {}), blank: blankRef.current, drawn: drawn.current, effects: !!engine.current?.effects, error }),
      next: () => act({ type: "command", cmd: "next" }),
      prev: () => act({ type: "command", cmd: "prev" }),
      goto: (slide: number) => act({ type: "command", cmd: "goto", slide }),
      end: () => act({ type: "command", cmd: "end" }),
    };
  }, [act, init.testMode, error]);

  const ended_ = status?.ended;
  return (
    <div className="kx-show" data-blank={blank ?? undefined} data-laser={laserOn ? "" : undefined} aria-label={`${init.title}, slide show`} role="application">
      <canvas ref={canvas} className="kx-show-canvas" aria-label={status ? `Slide ${status.order.indexOf(status.slide) + 1} of ${status.order.length}` : "Slide"} />
      {ended_ && <div className="kx-show-end">End of slide show. Click to exit.</div>}
      {blank && <div className="kx-show-blank" />}
      {laser && <div className="kx-show-laser" style={{ left: `${laser.x * 100}%`, top: `${laser.y * 100}%` }} />}
      {error && <div className="kx-show-error" role="alert">{error}</div>}
    </div>
  );
}

// ── The presenter view ───────────────────────────────────────────────────────

function Presenter({ init }: { init: Init }) {
  const [state, setState] = useState<StateMessage | null>(null);
  const [deck, setDeck] = useState<DeckInfo | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [noteSize, setNoteSize] = useState(18);
  const [laser, setLaser] = useState(false);
  const send = useCallback((c: Command) => bridge().send(c), []);

  useEffect(() => {
    void deckInfo(init.doc).then(setDeck, () => undefined);
    void deckNotes(init.doc).then(setNotes, () => undefined);
    const off = bridge().on((m) => {
      const msg = m as Message;
      if (msg?.type === "state") setState(msg);
    });
    // The show may have started before this window listened.
    send({ type: "command", cmd: "hello" });
    return off;
  }, [init.doc, send]);

  // The presenter's keys drive the show (T pauses the timer, R resets it, [ and ] the notes' size).
  const timer = useTimer();
  useEffect(() => {
    const typed = { digits: "" };
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.("button") && (e.key === " " || e.key === "Enter")) return;
      if (!e.metaKey && !e.ctrlKey) {
        if (e.key === "t" || e.key === "T") return timer.toggle();
        if (e.key === "r" || e.key === "R") return timer.reset();
        if (e.key === "[") return setNoteSize((s) => Math.max(12, s - 4));
        if (e.key === "]") return setNoteSize((s) => Math.min(48, s + 4));
      }
      const c = keyCommand(e, typed);
      if (!c) return;
      e.preventDefault();
      if (c.cmd === "laser" && !c.at) setLaser((on) => !on);
      else send(c);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [send, timer]);

  const status = state?.status;
  const order = status?.order ?? deck?.slides.filter((s) => !s.hidden).map((s) => s.index) ?? [];
  const at = status ? order.indexOf(status.slide) : -1;
  const next = status && !status.ended ? (status.step < status.steps ? status.slide : (status.next ?? order[at + 1] ?? undefined)) : undefined;
  const nextIsBuild = !!status && status.step < status.steps;

  return (
    <div className="kx-presenter" role="application" aria-label={`${init.title}, presenter view`}>
      <header className="kx-presenter-bar">
        <div className="kx-presenter-timer" aria-label="Time presenting">
          <span className="kx-presenter-elapsed">{clock(timer.elapsed)}</span>
          <button onClick={timer.toggle}>{timer.paused ? "Resume" : "Pause"}</button>
          <button onClick={timer.reset}>Reset</button>
        </div>
        <span className="kx-presenter-count">{status ? (status.ended ? "End of show" : `Slide ${at + 1} of ${order.length}`) : "Starting…"}</span>
        <span className="kx-presenter-clock">
          <Clock />
        </span>
        <div className="kx-presenter-actions">
          <button aria-pressed={state?.blank === "black"} onClick={() => send({ type: "command", cmd: "blank", blank: "black" })}>
            Black
          </button>
          <button aria-pressed={state?.blank === "white"} onClick={() => send({ type: "command", cmd: "blank", blank: "white" })}>
            White
          </button>
          <button aria-pressed={laser} onClick={() => setLaser((on) => !on)} title="Point at the slide (L)">
            Laser
          </button>
          <button onClick={() => void bridge().swap()} title="Show the slides on the other display">
            Swap Displays
          </button>
          <button className="kx-presenter-end" onClick={() => send({ type: "command", cmd: "end" })}>
            End Show
          </button>
        </div>
      </header>
      <main className="kx-presenter-main">
        <section className="kx-presenter-current" aria-label="Current slide">
          <SlidePicture
            doc={init.doc}
            slide={status?.ended ? undefined : status?.slide}
            stamp={`${status?.slide}:${status?.step}`}
            show={status?.show}
            laser={laser ? (p) => send({ type: "command", cmd: "laser", at: p }) : undefined}
            laserAt={state?.laser ?? null}
            ended={!!status?.ended}
          />
          <div className="kx-presenter-nav">
            <button onClick={() => send({ type: "command", cmd: "prev" })} aria-label="Previous">
              <Icon name="chevronLeft" size={12} /> Previous
            </button>
            <button onClick={() => send({ type: "command", cmd: "next" })} aria-label="Next">
              Next <Icon name="chevronRight" size={12} />
            </button>
          </div>
        </section>
        <aside className="kx-presenter-side">
          <section className="kx-presenter-next" aria-label="Next slide">
            <h2>{nextIsBuild ? "Next: animation on this slide" : next !== undefined ? "Next" : "End of show"}</h2>
            <SlidePicture doc={init.doc} slide={next} stamp={`${next}:${status?.step}`} show={status?.show} next small />
          </section>
          <section className="kx-presenter-notes" aria-label="Notes" style={{ fontSize: noteSize }}>
            <div className="kx-presenter-notes-size">
              <button onClick={() => setNoteSize((s) => Math.max(12, s - 4))} aria-label="Smaller notes">
                A−
              </button>
              <button onClick={() => setNoteSize((s) => Math.min(48, s + 4))} aria-label="Larger notes">
                A+
              </button>
            </div>
            {status && notes[status.slide]?.trim() ? notes[status.slide] : <p className="kx-presenter-none">No notes for this slide.</p>}
          </section>
        </aside>
      </main>
      <nav className="kx-presenter-strip" aria-label="Slides">
        {order.map((index, i) => (
          <button key={index} className="kx-presenter-thumb" aria-current={status?.slide === index ? "true" : undefined} onClick={() => send({ type: "command", cmd: "goto", slide: index })} title={deck?.slides[index]?.title || `Slide ${i + 1}`}>
            <SlidePicture doc={init.doc} slide={index} stamp="" small lazy />
            <span>{i + 1}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

/** A slide drawn by the host into a canvas the size of its box: the show's own frame for the
 *  current slide (its built state), else the slide alone. */
function SlidePicture({ doc, slide, stamp, show, next, small, lazy, laser, laserAt, ended }: { doc: number; slide?: number; stamp: string; show?: number; next?: boolean; small?: boolean; lazy?: boolean; laser?: (p: { x: number; y: number } | null) => void; laserAt?: { x: number; y: number } | null; ended?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!lazy);
  useEffect(() => {
    if (!lazy || !canvas.current) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setVisible(true));
    io.observe(canvas.current);
    return () => io.disconnect();
  }, [lazy]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || slide === undefined || !visible) {
      c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      return;
    }
    let live = true;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(c.clientWidth * dpr));
    c.height = Math.max(1, Math.round(c.clientHeight * dpr));
    // The show's own frames: the slide now as built so far, the next one as it first appears.
    const own = show !== undefined && (!small || next);
    const frame = own ? showFrame(doc, show, c.width, c.height, next ? slide : undefined, next).catch(() => slideThumb(doc, slide, c.width, c.height)) : slideThumb(doc, slide, c.width, c.height);
    void frame.then((f) => (live && f ? drawFrame(c, f) : undefined)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [doc, slide, stamp, show, next, small, visible]);
  const point = (e: ReactPointerEvent) => {
    if (!laser) return;
    const r = e.currentTarget.getBoundingClientRect();
    laser({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };
  return (
    <div className={`kx-presenter-slide${small ? " kx-presenter-slide-small" : ""}`} data-laser={laser ? "" : undefined} onPointerMove={point} onPointerLeave={() => laser?.(null)}>
      <canvas ref={canvas} />
      {ended && <span className="kx-presenter-ended">End of slide show</span>}
      {laserAt && !small && <i className="kx-show-laser" style={{ left: `${laserAt.x * 100}%`, top: `${laserAt.y * 100}%` }} />}
    </div>
  );
}

/** The show's frame of `slide` (default: the current one); `next` draws what the next click
 *  shows, the current slide's next build when it has one left. */
async function showFrame(doc: number, show: number, w: number, h: number, slide?: number, next?: boolean): Promise<Frame | null> {
  const { docxTransport } = await import("../transport");
  const { result, binary } = await docxTransport.invoke("show.frame", { doc, show, width: w, height: h, ...(slide !== undefined ? { slide } : {}), ...(next ? { next: true } : {}) });
  const r = (result ?? {}) as { w?: number; h?: number };
  if (!binary || !r.w || !r.h) throw Error("no frame");
  return { kind: "rgba", w: r.w, h: r.h, data: new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, binary.byteLength) };
}

function useTimer() {
  const [, setNow] = useState(0);
  const run = useRef({ start: performance.now(), paused: 0 as number, pausedAt: null as number | null });
  useEffect(() => {
    const id = window.setInterval(() => setNow((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  const r = run.current;
  const now = r.pausedAt ?? performance.now();
  return useMemo(
    () => ({
      elapsed: now - r.start - r.paused,
      paused: r.pausedAt !== null,
      toggle: () => {
        if (r.pausedAt === null) r.pausedAt = performance.now();
        else {
          r.paused += performance.now() - r.pausedAt;
          r.pausedAt = null;
        }
        setNow((n) => n + 1);
      },
      reset: () => {
        r.start = performance.now();
        r.paused = 0;
        r.pausedAt = r.pausedAt === null ? null : r.start;
        setNow((n) => n + 1);
      },
    }),
    [now, r],
  );
}

function Clock(): ReactNode {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ""}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
