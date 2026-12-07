// Help in the real window: What's new as a sheet at launch (once per release, three items at most),
// the corner card a lesson's "Show me in my library" opens (the demo plays and a ring points at the
// real control, while the window stays usable), the guided tour (only from Help), and the status
// bar's Help button, whose carousel shows the lessons for what the person is looking at.
// Cards that appear on their own share FirstUseTip's limits (explain.tsx): one a session, never
// while the person reads or types, and Settings › General › Tips turns them all off.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@key/design-system";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { useDismiss } from "@key-reader/ui/dismiss";
import { Icon } from "../icons";
import { Demo, DemoFigure, demoCaptions, type DemoSeek } from "../demos/Demo";
import { GlobalDrawer } from "../GlobalDrawer";
import { useOverlayFrames } from "../overlay-frames";
import { toast } from "../item-actions";
import { bridge } from "../library-api";
import { claimSessionCard, setTipHelp, setTipsShown, useTips } from "../explain";
import type { ContributedStatus } from "../contributions/status";
import { currentRelease, markDone, releaseUnread, writeSeen } from "./guidance";
import { lesson as lessonById, lessonsFor, lessonsHere, type Lesson } from "./lessons";
import { openHelp, showCard, showMe, useCard, useHelpPlace, useSeen } from "./nav";
import "./help.css";

const automation = () => !!(window as unknown as { key?: { automation?: boolean } }).key?.automation;

// ── Reading or typing ───────────────────────────────────────────────────────────────────────
// The person is busy while a field or an editor has the keyboard, and for a few seconds after
// they type or scroll: no card appears on its own then.
let lastActive = 0;
if (typeof window !== "undefined") {
  const mark = () => void (lastActive = performance.now());
  window.addEventListener("keydown", mark, true);
  window.addEventListener("wheel", mark, { capture: true, passive: true });
  window.addEventListener("scroll", mark, { capture: true, passive: true });
}
export function personBusy() {
  const el = document.activeElement as HTMLElement | null;
  const editing = !!el && (el.isContentEditable || el.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, select"));
  return editing || performance.now() - lastActive < 4000;
}
/** Tips that a lesson shows in full: their "Show me" opens it in the corner. */
const TIP_LESSONS: Record<string, string> = { "tip.find-pdf": "fulltext", "tip.proxies": "fulltext", "tip.inbox-keys": "follow" };
setTipHelp({
  busy: personBusy,
  lesson: (tip) => {
    const id = TIP_LESSONS[tip];
    return id ? () => showMe(id) : undefined;
  },
});

/** Where a lesson's control is on screen now, followed as the window changes. */
function useTarget(selector: string | undefined) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!selector) return void (setEl(null), setBox(null));
    let frame = 0;
    const find = () => {
      const found = [...document.querySelectorAll<HTMLElement>(selector)].find((n) => {
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
      });
      const r = found?.getBoundingClientRect() ?? null;
      setEl((now) => (now === (found ?? null) ? now : (found ?? null)));
      setBox((now) => (now && r && now.x === r.x && now.y === r.y && now.width === r.width && now.height === r.height ? now : r));
    };
    find();
    const timer = setInterval(find, 400);
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(find);
    };
    addEventListener("resize", soon);
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      removeEventListener("resize", soon);
    };
  }, [selector]);
  return { el, box };
}

/** A ring around a control: a pointer (corner card) or, with `dim`, the one lit place (the tour). */
function Ring({ box, dim, pad = 4 }: { box: DOMRect; dim?: boolean; pad?: number }) {
  return createPortal(
    <div
      className="kx-help-ring"
      data-dim={dim || undefined}
      aria-hidden="true"
      style={{ left: box.left - pad, top: box.top - pad, width: box.width + 2 * pad, height: box.height + 2 * pad }}
    />,
    document.body,
  );
}

// ── Corner card ─────────────────────────────────────────────────────────────────────────────
function CornerCard({ lesson, onClose }: { lesson: Lesson; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [seek, setSeek] = useState<DemoSeek>();
  const caps = demoCaptions(lesson.demo);
  const { box } = useTarget(lesson.anchor);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <>
      {box && <Ring box={box} />}
      {createPortal(
        <aside className="kx-help-corner" role="complementary" aria-label={`Help: ${lesson.title}`}>
          <header>
            <b>{lesson.title}</b>
            <button type="button" className="kx-help-icon" aria-label="Close" onClick={onClose}>
              <Icon name="close" size={10} />
            </button>
          </header>
          <Demo id={lesson.demo} seek={seek} onStep={(n) => (setStep(n), n === caps.length - 1 && markDone(lesson.id))} />
          <p className="kx-help-corner-cap" aria-live="polite">
            <i>
              {step + 1} of {caps.length}
            </i>
            <span>{caps[step]}</span>
          </p>
          <footer>
            <button type="button" className="kx-help-icon" aria-label="Play again" title="Play again" onClick={() => setSeek({ step: 0, at: Date.now() })}>
              <Icon name="play" size={12} />
            </button>
            {box && <small>The ring shows where this is in your window.</small>}
            <span className="kx-help-sp" />
            <Button
              variant="ghost"
              size="compact"
              onClick={() => {
                onClose();
                openHelp({ page: "lessons", lesson: lesson.id });
              }}
            >
              Open the lesson
            </Button>
          </footer>
        </aside>,
        document.body,
      )}
    </>
  );
}

// ── Guided tour ─────────────────────────────────────────────────────────────────────────────
const TOUR = [
  { anchor: ".kx-add > .kx-button-primary", title: "Add sources", text: "Paste a DOI or an article link, or drop PDFs on the library. The arrow beside Add imports from Zotero." },
  { anchor: ".kx-search-row", title: "Search everything", text: "Search your notes, sources, highlights and the full text of your PDFs. The shortcut is ⌘⇧F." },
  { anchor: '[data-sidebar-section="inbox"]', title: "Inbox", text: "New works from the people, journals and searches you follow arrive here." },
  { anchor: '[data-status-item="help"]', title: "Help for this view", text: "Click Help for the lessons about what you are looking at, or to open the Help tab." },
];
function Tour({ onClose }: { onClose: () => void }) {
  // Stops whose control is not on screen are left out (the library may still be opening).
  const [stops, setStops] = useState<typeof TOUR | null>(null);
  useEffect(() => {
    let tries = 0;
    const timer = setInterval(() => {
      const shown = TOUR.filter((s) => [...document.querySelectorAll(s.anchor)].some((n) => n.getBoundingClientRect().width > 0));
      if (shown.length >= 2 || ++tries > 15) {
        clearInterval(timer);
        setStops(shown);
      }
    }, 150);
    return () => clearInterval(timer);
  }, []);
  const [at, setAt] = useState(0);
  const stop = stops?.[at];
  const { el, box } = useTarget(stop?.anchor);
  const card = useRef<HTMLDivElement>(null);
  const frames = useOverlayFrames("help-tour");
  useAnchoredOverlay(!!el, card, el, { placement: "bottom-start", gap: 12 });
  const count = stops?.length ?? 0;
  useEffect(() => {
    if (stops && !stops.length) {
      toast("Open your library to take the tour");
      onClose();
    }
  }, [stops, onClose]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && at < count - 1) setAt(at + 1);
      else if (e.key === "ArrowLeft" && at > 0) setAt(at - 1);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [at, count, onClose]);
  useLayoutEffect(() => card.current?.focus({ preventScroll: true }), [at, !!el]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!stop) return null;
  const last = at === count - 1;
  return createPortal(
    <>
      {frames.map((f) => (
        <img key={f.id} className="key-native-overlay-frame" alt="" draggable={false} src={f.image} style={{ left: f.x, top: f.y, width: f.width, height: f.height }} />
      ))}
      <div className="kx-help-tour-catch" onPointerDown={(e) => e.preventDefault()} />
      {box && <Ring box={box} dim />}
      <div ref={card} className="kx-help-tourcard" role="dialog" aria-modal="true" aria-label={`Tour: ${stop.title}`} tabIndex={-1} hidden={!el}>
        <h3>{stop.title}</h3>
        <p>{stop.text}</p>
        <footer>
          <small>
            {at + 1} of {count}
          </small>
          <span className="kx-help-sp" />
          <Button variant="ghost" size="compact" onClick={onClose}>
            End tour
          </Button>
          {at > 0 && (
            <Button size="compact" onClick={() => setAt(at - 1)}>
              Back
            </Button>
          )}
          <Button variant="primary" size="compact" onClick={() => (last ? onClose() : setAt(at + 1))}>
            {last ? "Done" : "Next"}
          </Button>
        </footer>
      </div>
    </>,
    document.body,
  );
}

// ── What's new sheet ────────────────────────────────────────────────────────────────────────
function WhatsNewSheet({ onClose }: { onClose: () => void }) {
  const items = currentRelease.items.filter((i) => i.demo).slice(0, 3);
  const [at, setAt] = useState(0);
  const item = items[at];
  const last = at === items.length - 1;
  if (!item) return null;
  return (
    <GlobalDrawer presentation="sheet" label="What's new in Key" onClose={onClose}>
      <div className="key-property-editor kx-help-sheet" role="dialog" aria-label="What's new in Key">
        {item.demo && <DemoFigure key={item.id} id={item.demo} caption={false} />}
        <div className="kx-help-sheet-text">
          <small>
            What's new in Key {currentRelease.version}
          </small>
          <h2>{item.title}</h2>
          <p>{item.body}</p>
        </div>
        <footer className="kx-help-sheet-foot">
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              openHelp({ page: "new" });
            }}
          >
            See everything new
          </Button>
          <span className="kx-help-dots">
            {items.map((i, n) => (
              <button key={i.id} type="button" aria-label={`Item ${n + 1} of ${items.length}`} aria-current={n === at || undefined} onClick={() => setAt(n)} />
            ))}
          </span>
          {!last && <Button onClick={onClose}>Skip</Button>}
          <Button variant="primary" autoFocus onClick={() => (last ? onClose() : setAt(at + 1))}>
            {last ? "Done" : "Next"}
          </Button>
        </footer>
      </div>
    </GlobalDrawer>
  );
}

/** Mounted once per window (an app.end host): What's new at launch, and the cards Help asks for. */
export function HelpOverlays() {
  const card = useCard();
  const tips = useTips();
  // What's new, once per release at launch: not on the first run (the welcome shows then), not
  // with tips off, and only while nothing else took this session's card.
  useEffect(() => {
    if (!releaseUnread() || automation()) return;
    let live = true;
    const timer = setTimeout(() => {
      void bridge()
        .appSettings()
        .then(({ settings }) => {
          if (!live || !releaseUnread()) return;
          if (!settings.onboarded) return void writeSeen({ release: currentRelease.version });
          if ((settings as { tips?: { off?: boolean } }).tips?.off || personBusy() || !claimSessionCard("whats-new")) return;
          writeSeen({ release: currentRelease.version });
          showCard({ kind: "new" });
        })
        .catch(() => {});
    }, 1500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  const close = () => showCard(null);
  if (card?.kind === "new" && !tips.off) return <WhatsNewSheet onClose={close} />;
  if (card?.kind === "tour") return <Tour onClose={close} />;
  if (card?.kind === "corner") {
    const l = lessonById(card.lesson);
    return l ? <CornerCard key={l.id} lesson={l} onClose={close} /> : null;
  }
  return null;
}

// ── The status bar's Help button ────────────────────────────────────────────────────────────
function HelpCarousel({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const place = useHelpPlace();
  const seen = useSeen();
  const tips = useTips();
  const [here] = useState(() => lessonsHere(place).length > 0);
  const [lessons] = useState(() => lessonsFor(place, seen.done ?? []));
  const news = releaseUnread();
  const slides = [...(news ? ["new" as const] : []), ...lessons];
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  useDismiss(true, { refs: [box, anchorRef], onDismiss: onClose, scroll: false });
  useAnchoredOverlay(true, box, anchor, { placement: "top-end", gap: 6 });
  const frames = useOverlayFrames("help-popover");
  const slide = slides[at];
  const lead = currentRelease.items[0];
  return createPortal(
    <>
      {frames.map((f) => (
        <img key={f.id} className="key-native-overlay-frame" alt="" draggable={false} src={f.image} style={{ left: f.x, top: f.y, width: f.width, height: f.height }} />
      ))}
      <div ref={box} className="kx-help-pop" role="dialog" aria-label="Help for this view">
        {slide === "new" ? (
          <div className="kx-help-pop-slide" key="new">
            {lead?.demo && <Demo id={lead.demo} />}
            <small>What's new in Key {currentRelease.version}</small>
            <h3>{lead?.title}</h3>
            <p>{lead?.body}</p>
            <div className="kx-help-actions">
              <Button variant="primary" size="compact" onClick={() => (onClose(), openHelp({ page: "new" }))}>
                See what's new
              </Button>
            </div>
          </div>
        ) : slide ? (
          <div className="kx-help-pop-slide" key={slide.id}>
            <Demo id={slide.demo} />
            <small>{here ? "For what you are looking at" : "Start here"}</small>
            <h3>{slide.title}</h3>
            <p>{slide.summary}</p>
            <div className="kx-help-actions">
              {slide.place && (
                <Button variant="primary" size="compact" onClick={() => (onClose(), showMe(slide.id))}>
                  Show me
                </Button>
              )}
              <Button size="compact" onClick={() => (onClose(), openHelp({ page: "lessons", lesson: slide.id }))}>
                Open the lesson
              </Button>
            </div>
          </div>
        ) : null}
        {slides.length > 1 && (
          <div className="kx-help-pop-nav">
            <button type="button" className="kx-help-icon" aria-label="Previous" disabled={at === 0} onClick={() => setAt(at - 1)}>
              <Icon name="chevronLeft" size={11} />
            </button>
            <span className="kx-help-dots">
              {slides.map((s, n) => (
                <button key={typeof s === "string" ? s : s.id} type="button" aria-label={`${n + 1} of ${slides.length}`} aria-current={n === at || undefined} onClick={() => setAt(n)} />
              ))}
            </span>
            <button type="button" className="kx-help-icon" aria-label="Next" disabled={at === slides.length - 1} onClick={() => setAt(at + 1)}>
              <Icon name="chevronRight" size={11} />
            </button>
          </div>
        )}
        <footer className="kx-help-pop-foot">
          <Button variant="ghost" size="compact" onClick={() => (onClose(), openHelp())}>
            Open Help
            <Icon name="arrowRight" size={11} aria-hidden="true" />
          </Button>
          <span className="kx-help-sp" />
          <label className="kx-help-switch">
            <input type="checkbox" className="kx-switch" checked={!tips.off} onChange={(e) => setTipsShown(e.target.checked)} />
            Show tips as I work
          </label>
        </footer>
      </div>
    </>,
    document.body,
  );
}

/** The status item's hook (contributions/status.tsx): the Help button and its carousel. */
export function useHelpStatus(): ContributedStatus {
  const [open, setOpen] = useState<HTMLElement | null>(null);
  return {
    item: { id: "help", label: "Help", icon: "help", title: "Help for what you are looking at", active: !!open, priority: 30 },
    onClick: (anchor) => setOpen((now) => (now ? null : anchor)),
    extra: open ? <HelpCarousel anchor={open} onClose={() => setOpen(null)} /> : undefined,
  };
}
