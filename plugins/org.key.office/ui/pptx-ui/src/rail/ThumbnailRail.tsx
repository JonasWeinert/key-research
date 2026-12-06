// The slide rail (PowerPoint's thumbnail pane): every slide as a numbered picture, only the ones
// near the view drawn. Click shows a slide, ⇧-click selects a range, ⌘-click adds one; drag
// moves the selected slides; right click offers New / Duplicate / Delete / Hide; ↑ ↓ Home End
// move between slides, Delete removes them, Return adds one after. Sections head their slides.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { useEditorState } from "@key/office-kit/state/editor";
import { useDeck, type PptxController } from "../state/controller";
import { moveSlides, sectionAt, sectionMenu, slideMenu } from "./slide-menu";
import { SlideThumb } from "./thumbs";
import { InlineIcon as Icon } from "@key/office-kit/icons";

const PAD = 10;
const GAP = 12;
const SECTION_H = 26;
/** Slides drawn beyond the view on each side. */
const OVERSCAN = 3;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

interface Row {
  index: number;
  top: number;
  /** A section's name above this slide. */
  section?: string;
}

/** Where each slide sits: tops in px, sections taking a header's height. */
function rowsFor(count: number, itemH: number, sections: { name: string; start: number }[]): { rows: Row[]; height: number } {
  const starts = new Map(sections.map((s) => [s.start, s.name]));
  const rows: Row[] = [];
  let y = PAD;
  for (let i = 0; i < count; i++) {
    const section = starts.get(i);
    if (section !== undefined) y += SECTION_H;
    rows.push({ index: i, top: y, section });
    y += itemH + GAP;
  }
  return { rows, height: y - GAP + PAD };
}

export function ThumbnailRail({ editor }: { editor: PptxController }) {
  const slides = useDeck((d) => d.slides, editor);
  const sections = useDeck((d) => d.sections, editor);
  const current = useDeck((d) => d.current, editor);
  const selected = useDeck((d) => d.selected, editor);
  const first = useEditorState((s) => s.pages[0]);
  const aspect = first ? first.h / first.w : 0.5625;
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(180);
  const [view, setView] = useState({ top: 0, height: 600 });
  const [menu, setMenu] = useState<{ x: number; y: number; section?: number } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; id: number; started: boolean; index: number } | null>(null);

  // The number column and padding take 36 px; the picture the rest.
  const thumbW = Math.max(60, width - 36 - PAD);
  const itemH = Math.round(thumbW * aspect);
  const { rows, height } = rowsFor(slides.length, itemH, sections);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      setView({ top: el.scrollTop, height: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The current slide stays in view (Page Down, a link, a new slide).
  useEffect(() => {
    const el = scroller.current;
    const r = rows[current];
    if (!el || !r) return;
    if (r.top < el.scrollTop + PAD) el.scrollTop = r.top - PAD - (r.section ? SECTION_H : 0);
    else if (r.top + itemH > el.scrollTop + el.clientHeight - PAD) el.scrollTop = r.top + itemH - el.clientHeight + PAD;
  }, [current, itemH]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = rows.filter((r) => r.top + itemH >= view.top - OVERSCAN * itemH && r.top <= view.top + view.height + OVERSCAN * itemH);

  const indexAt = (clientY: number): number => {
    const el = scroller.current!;
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop;
    for (const r of rows) if (y < r.top + itemH / 2) return r.index;
    return slides.length;
  };

  const pick = (index: number, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    const add = isMac ? e.metaKey : e.ctrlKey;
    void editor.goTo(index, { select: e.shiftKey ? "range" : add ? "add" : "only" });
  };

  const onKey = (e: React.KeyboardEvent) => {
    const go = (i: number) => {
      e.preventDefault();
      void editor.goTo(i, { select: e.shiftKey ? "range" : "only" });
    };
    if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "PageDown") go(current + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "PageUp") go(current - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(slides.length - 1);
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void editor.run("slide.delete");
    } else if (e.key === "Enter") {
      e.preventDefault();
      void editor.run("slide.new");
    } else if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      void editor.run("slide.duplicate");
    }
  };

  return (
    <nav className="kpx-rail" aria-label="Slides">
      <div
        ref={scroller}
        className="kpx-rail-scroll"
        tabIndex={0}
        role="listbox"
        aria-multiselectable="true"
        aria-activedescendant={`kpx-rail-${current}`}
        onKeyDown={onKey}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        onContextMenu={(e) => {
          e.preventDefault();
          const header = (e.target as HTMLElement).closest<HTMLElement>("[data-section]");
          if (header) return setMenu({ x: e.clientX, y: e.clientY, section: Number(header.dataset.section) });
          const t = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]");
          if (t) {
            const i = Number(t.dataset.slide);
            if (!selected.includes(i)) void editor.goTo(i);
          }
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onPointerDown={(e) => {
          const t = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]");
          if (!t || e.button !== 0) return;
          const i = Number(t.dataset.slide);
          if (!(e.shiftKey || e.metaKey || e.ctrlKey) && selected.includes(i) && selected.length > 1) {
            // A press on a selected slide keeps the selection for a drag; a click picks it alone.
            drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, started: false, index: i };
          } else {
            pick(i, e);
            drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, started: false, index: -1 };
          }
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          if (!d.started && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
          d.started = true;
          setDrop(indexAt(e.clientY));
          // Near the edges the rail scrolls.
          const el = scroller.current!;
          const r = el.getBoundingClientRect();
          if (e.clientY < r.top + 24) el.scrollTop -= 12;
          else if (e.clientY > r.bottom - 24) el.scrollTop += 12;
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.id !== e.pointerId) return;
          if (d.started && drop !== null) void moveSlides(editor, drop);
          else if (!d.started && d.index >= 0) void editor.goTo(d.index);
          setDrop(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDrop(null);
        }}
      >
        <div className="kpx-rail-content" style={{ height }}>
          {shown.map((r) => {
            const s = slides[r.index];
            const on = selected.includes(r.index);
            return (
              <div key={s && s.id >= 0 ? `id${s.id}` : `i${r.index}`}>
                {r.section !== undefined && (
                  <div className="kpx-rail-section" style={{ top: r.top - SECTION_H }} data-section={sectionAt(sections, r.index)}>
                    {r.section || "Untitled Section"}
                  </div>
                )}
                <div
                  id={`kpx-rail-${r.index}`}
                  className={`kpx-rail-item${r.index === current ? " is-current" : ""}${on ? " is-selected" : ""}${s?.hidden ? " is-hidden" : ""}`}
                  style={{ top: r.top, height: itemH }}
                  data-slide={r.index}
                  role="option"
                  aria-selected={on}
                  aria-label={`Slide ${r.index + 1}${s?.title ? `: ${s.title}` : ""}${s?.hidden ? " (hidden)" : ""}`}
                >
                  <span className="kpx-rail-num">
                    {r.index + 1}
                    {s?.hasAnimations || s?.hasTransition ? <span className="kpx-rail-star" title="Has animations or a transition"><Icon name="animation" size={11} /></span> : null}
                  </span>
                  <span className="kpx-rail-thumb" style={{ width: thumbW, height: itemH }}>
                    <SlideThumb editor={editor} slide={s} index={r.index} />
                  </span>
                </div>
              </div>
            );
          })}
          {drop !== null && <div className="kpx-rail-drop" style={{ top: (rows[drop]?.top ?? height - PAD + GAP) - GAP / 2 - 1 }} />}
        </div>
      </div>
      {menu && <MenuPopover anchor={menu} spec={menu.section !== undefined && menu.section >= 0 ? sectionMenu(editor, menu.section) : slideMenu(editor)} onClose={() => setMenu(null)} label={menu.section !== undefined ? "Section" : "Slide"} />}
    </nav>
  );
}
