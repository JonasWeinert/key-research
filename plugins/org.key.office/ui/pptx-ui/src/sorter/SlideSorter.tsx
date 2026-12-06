// Slide Sorter view: the deck as a grid of slides, sections as headed rows, sized by the zoom
// slider. Click selects (⇧ a range, ⌘ adds), drag moves the selected slides, double-click or
// Return opens a slide in Normal view, the arrow keys move between slides, Delete removes them.
import { useLayoutEffect, useRef, useState } from "react";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { useEditorState } from "@key/office-kit/state/editor";
import { useDeck, type PptxController } from "../state/controller";
import { moveSlides, sectionAt, sectionMenu, slideMenu } from "../rail/slide-menu";
import { SlideThumb } from "../rail/thumbs";
import { InlineIcon as Icon } from "@key/office-kit/icons";

const PAD = 28;
const GAP_X = 28;
const GAP_Y = 40;
const SECTION_H = 34;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

interface Cell {
  index: number;
  x: number;
  y: number;
}

/** Cells row by row; a section starts a new row with its header above. */
function layout(count: number, sections: { name: string; start: number }[], width: number, w: number, h: number) {
  const columns = Math.max(1, Math.floor((width - 2 * PAD + GAP_X) / (w + GAP_X)));
  const starts = new Map(sections.map((s) => [s.start, s.name]));
  const cells: Cell[] = [];
  const headers: { name: string; y: number; start: number }[] = [];
  let y = PAD;
  let col = 0;
  for (let i = 0; i < count; i++) {
    if (starts.has(i)) {
      if (col) {
        y += h + GAP_Y;
        col = 0;
      }
      headers.push({ name: starts.get(i) || "Untitled Section", y, start: i });
      y += SECTION_H;
    }
    cells.push({ index: i, x: PAD + col * (w + GAP_X), y });
    col++;
    if (col === columns) {
      col = 0;
      y += h + GAP_Y;
    }
  }
  const height = (col ? y + h + GAP_Y : y) - GAP_Y + PAD + 18;
  return { cells, headers, columns, height };
}

export function SlideSorter({ editor }: { editor: PptxController }) {
  const slides = useDeck((d) => d.slides, editor);
  const sections = useDeck((d) => d.sections, editor);
  const current = useDeck((d) => d.current, editor);
  const selected = useDeck((d) => d.selected, editor);
  const size = useDeck((_d, c) => c.sorterSize, editor);
  const first = useEditorState((s) => s.pages[0]);
  const aspect = first ? first.h / first.w : 0.5625;
  const box = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 800, top: 0, height: 600 });
  const [menu, setMenu] = useState<{ x: number; y: number; section?: number } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const drag = useRef<{ x: number; y: number; id: number; started: boolean; index: number } | null>(null);
  const w = size;
  const h = Math.round(size * aspect);
  const { cells, headers, columns, height } = layout(slides.length, sections, viewport.width, w, h);

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setViewport({ width: el.clientWidth, top: el.scrollTop, height: el.clientHeight }));
    ro.observe(el);
    el.focus();
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    const c = cells[current];
    if (!el || !c) return;
    if (c.y < el.scrollTop) el.scrollTop = c.y - PAD;
    else if (c.y + h > el.scrollTop + el.clientHeight) el.scrollTop = c.y + h + 18 - el.clientHeight + PAD;
  }, [current, w]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = cells.filter((c) => c.y + h + 20 >= viewport.top - h && c.y <= viewport.top + viewport.height + h);

  const indexAt = (clientX: number, clientY: number): number => {
    const el = box.current!;
    const r = el.getBoundingClientRect();
    const x = clientX - r.left + el.scrollLeft;
    const y = clientY - r.top + el.scrollTop;
    let best = slides.length;
    let bestD = Infinity;
    for (const c of cells) {
      // Before a slide: its left edge; after the last in a row: its right edge.
      for (const [edge, at] of [[c.x - GAP_X / 2, c.index], [c.x + w + GAP_X / 2, c.index + 1]] as const) {
        const d = (x - edge) ** 2 + (y - (c.y + h / 2)) ** 2 * 4;
        if (d < bestD) {
          bestD = d;
          best = at;
        }
      }
    }
    return best;
  };
  const dropAt = (i: number) => {
    const c = cells[i];
    if (c) return { left: c.x - GAP_X / 2 - 1, top: c.y };
    const last = cells[cells.length - 1];
    return last ? { left: last.x + w + GAP_X / 2 - 1, top: last.y } : { left: PAD, top: PAD };
  };

  const onKey = (e: React.KeyboardEvent) => {
    const go = (i: number) => {
      e.preventDefault();
      void editor.goTo(i, { select: e.shiftKey ? "range" : "only" });
    };
    if (e.key === "ArrowRight") go(current + 1);
    else if (e.key === "ArrowLeft") go(current - 1);
    else if (e.key === "ArrowDown") go(current + columns);
    else if (e.key === "ArrowUp") go(current - columns);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(slides.length - 1);
    else if (e.key === "Enter") {
      e.preventDefault();
      void editor.run("view.normal");
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void editor.run("slide.delete");
    } else if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      void editor.run("slide.duplicate");
    }
  };

  return (
    <div
      ref={box}
      className="kpx-sorter"
      tabIndex={0}
      role="listbox"
      aria-label="Slide Sorter"
      aria-multiselectable="true"
      onKeyDown={onKey}
      onScroll={(e) => setViewport({ width: e.currentTarget.clientWidth, top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      onContextMenu={(e) => {
        e.preventDefault();
        const header = (e.target as HTMLElement).closest<HTMLElement>("[data-section]");
        if (header) return setMenu({ x: e.clientX, y: e.clientY, section: Number(header.dataset.section) });
        const t = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]");
        if (t && !selected.includes(Number(t.dataset.slide))) void editor.goTo(Number(t.dataset.slide));
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onPointerDown={(e) => {
        const t = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]");
        if (!t || e.button !== 0) return;
        const i = Number(t.dataset.slide);
        const add = isMac ? e.metaKey : e.ctrlKey;
        if (!(e.shiftKey || add) && selected.includes(i) && selected.length > 1) drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, started: false, index: i };
        else {
          void editor.goTo(i, { select: e.shiftKey ? "range" : add ? "add" : "only" });
          drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, started: false, index: -1 };
        }
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        if (!d.started && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
        d.started = true;
        setDrop(indexAt(e.clientX, e.clientY));
        const el = box.current!;
        const r = el.getBoundingClientRect();
        if (e.clientY < r.top + 32) el.scrollTop -= 16;
        else if (e.clientY > r.bottom - 32) el.scrollTop += 16;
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
      onDoubleClick={(e) => {
        // The press captured the pointer, so the click lands on the sorter itself: find the slide under it.
        const t = (e.target as HTMLElement).closest<HTMLElement>("[data-slide]") ?? document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-slide]");
        if (t) void editor.goTo(Number(t.dataset.slide)).then(() => editor.run("view.normal"));
      }}
    >
      <div className="kpx-sorter-content" style={{ height }}>
        {headers.map((s) => (
          <div key={`s${s.y}`} className="kpx-sorter-section" style={{ top: s.y, left: PAD }} data-section={sectionAt(sections, s.start)}>
            {s.name}
          </div>
        ))}
        {shown.map((c) => {
          const s = slides[c.index];
          const on = selected.includes(c.index);
          return (
            <div
              key={s && s.id >= 0 ? `id${s.id}` : `i${c.index}`}
              className={`kpx-sorter-item${c.index === current ? " is-current" : ""}${on ? " is-selected" : ""}${s?.hidden ? " is-hidden" : ""}`}
              style={{ left: c.x, top: c.y, width: w }}
              data-slide={c.index}
              role="option"
              aria-selected={on}
              aria-label={`Slide ${c.index + 1}${s?.title ? `: ${s.title}` : ""}${s?.hidden ? " (hidden)" : ""}`}
            >
              <span className="kpx-sorter-thumb" style={{ height: h }}>
                <SlideThumb editor={editor} slide={s} index={c.index} />
              </span>
              <span className="kpx-sorter-num">
                {c.index + 1}
                {s?.hasAnimations || s?.hasTransition ? <span className="kpx-rail-star" title="Has animations or a transition"><Icon name="animation" size={11} /></span> : null}
              </span>
            </div>
          );
        })}
        {drop !== null && <div className="kpx-sorter-drop" style={{ ...dropAt(drop), height: h }} />}
      </div>
      {menu && <MenuPopover anchor={menu} spec={menu.section !== undefined && menu.section >= 0 ? sectionMenu(editor, menu.section) : slideMenu(editor)} onClose={() => setMenu(null)} label={menu.section !== undefined ? "Section" : "Slide"} />}
    </div>
  );
}
