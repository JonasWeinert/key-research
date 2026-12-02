// Selection pane (egui selpane.rs): the current slide's objects front-most first, a group's
// members under it (fold with the twisty). Click selects (⌘ adds or removes, ⇧ a run), the eye
// shows or hides, the lock locks; double-click or F2 renames in place; drag a row among its
// siblings, or Bring Forward / Send Backward, to change the stacking order. Keys while the list
// has focus: ↑↓ (Home, End) move the selection, F2 renames, Space shows or hides.
import { useEffect, useMemo, useRef, useState } from "react";
import { Glyph, IconButton, Notice, PaneButton, Placeholder, read, useLive } from "@key/office-kit/panes/kit";
import { useEditorState, type EditorController } from "@key/office-kit/state/editor";
import { useDeck, type PptxController } from "../state/controller";
import { errorOf, pane, runIn, selectionKey } from "./common";
import { dropIndex, layerRows, lockedIn, type LayerRow, type ShapeSummary } from "./layers";

interface Loaded {
  shapes: ShapeSummary[];
  locked: Set<number>;
}

async function load(editor: EditorController): Promise<Loaded> {
  const slide = await read<{ shapes?: ShapeSummary[] }>(editor, "slide.inspect");
  const shapes = slide?.shapes ?? [];
  // The summary leaves out locks: each top-level object's full model has them (its members' too).
  const models = await Promise.all(shapes.map((s) => read<{ shape?: unknown }>(editor, "shape.inspect", { id: s.id }).catch(() => null)));
  const locked = new Set<number>();
  for (const m of models) lockedIn(m?.shape, locked);
  return { shapes, locked };
}

const folded = new Set<number>();

function SelectionPane({ editor }: { editor: EditorController }) {
  const slide = useDeck((d) => d.current, editor as PptxController);
  const { data, error, reload } = useLive(editor, () => load(editor), [slide]);
  const key = useEditorState((s) => selectionKey(s.selection));
  const selected = useMemo(() => (key ? key.split(",").map(Number) : []), [key]);
  const selectedKey = selected.join(",");
  const [, bump] = useState(0);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: number; over: number | null; before: boolean } | null>(null);
  const anchor = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => (data ? layerRows(data.shapes, folded, data.locked) : []), [data, folded.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const focused = rows.find((r) => selected.includes(r.id)) ?? null;

  // Keep the selected row in view as the canvas selection changes.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedKey]);

  const act = async (id: string, params: unknown) => {
    try {
      setProblem(null);
      await runIn(editor, id, params);
    } catch (e) {
      setProblem(errorOf(e));
    }
    reload();
  };
  const select = (row: LayerRow, e?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => {
    const toggle = !!(e?.metaKey || e?.ctrlKey);
    if (e?.shiftKey && anchor.current != null) {
      const a = rows.findIndex((r) => r.id === anchor.current);
      const k = rows.findIndex((r) => r.id === row.id);
      if (a >= 0 && k >= 0) {
        const [lo, hi] = a <= k ? [a, k] : [k, a];
        const ids = rows.slice(lo, hi + 1).filter((r) => r.parent === row.parent).map((r) => r.id);
        return void act("selection.select", { ids, add: toggle });
      }
    }
    anchor.current = row.id;
    void act("selection.select", { id: row.id, toggle });
  };
  const visibility = (row: LayerRow) => void act("shape.visible", { ids: [row.id], visible: row.hidden });
  const reorder = (row: LayerRow, index: number) => {
    if (index < 0 || index >= row.siblings || index === row.index) return;
    void act("arrange.reorder", { id: row.id, index });
  };
  const fold = (row: LayerRow) => {
    if (folded.has(row.id)) folded.delete(row.id);
    else folded.add(row.id);
    bump((n) => n + 1);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (renaming != null || !rows.length) return;
    const at = focused ? rows.indexOf(focused) : -1;
    const go = (k: number) => {
      e.preventDefault();
      const row = rows[Math.max(0, Math.min(rows.length - 1, k))];
      if (row) select(row, { shiftKey: e.shiftKey });
    };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? 0 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(rows.length - 1);
    else if (e.key === "F2" && focused) {
      e.preventDefault();
      setRenaming(focused.id);
    } else if (e.key === " " && focused) {
      e.preventDefault();
      visibility(focused);
    } else if (e.key === "ArrowRight" && focused?.group && folded.has(focused.id)) fold(focused);
    else if (e.key === "ArrowLeft" && focused?.group && !folded.has(focused.id)) fold(focused);
    else return;
    e.stopPropagation();
  };

  return (
    <div className="kpxp-layers">
      <div className="kdxp-actions kpxp-toolbar">
        <PaneButton onClick={() => void act("selection.showAll", {})}>Show All</PaneButton>
        <PaneButton onClick={() => void act("selection.hideAll", {})}>Hide All</PaneButton>
        <span className="kpxp-grow" />
        <IconButton label="Bring Forward" disabled={!focused || focused.index >= focused.siblings - 1} onClick={() => focused && reorder(focused, focused.index + 1)}>
          <Glyph name="up" />
        </IconButton>
        <IconButton label="Send Backward" disabled={!focused || focused.index <= 0} onClick={() => focused && reorder(focused, focused.index - 1)}>
          <Glyph name="down" />
        </IconButton>
      </div>
      {(error || problem) && <Notice tone="bad">{problem ?? error}</Notice>}
      {data && !rows.length && <Placeholder>There are no objects on this slide.</Placeholder>}
      <div ref={list} className="kpxp-list" role="tree" aria-label="Objects on this slide" aria-multiselectable="true" tabIndex={0} onKeyDown={onKey}>
        {rows.map((row) => {
          const on = selected.includes(row.id);
          const dropLine = drag?.over === row.id ? (drag.before ? "before" : "after") : undefined;
          return (
            <div
              key={row.id}
              className="kdxp-row kpxp-layer"
              role="treeitem"
              aria-level={row.depth + 1}
              aria-selected={on}
              aria-expanded={row.group ? !folded.has(row.id) : undefined}
              data-dim={row.hidden || row.dimmed || undefined}
              data-drop={dropLine}
              style={{ paddingLeft: 6 + row.depth * 14 }}
              draggable={renaming !== row.id}
              onClick={(e) => select(row, e)}
              onDoubleClick={() => setRenaming(row.id)}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", String(row.id));
                setDrag({ id: row.id, over: null, before: false });
              }}
              onDragOver={(e) => {
                if (!drag) return;
                const r = e.currentTarget.getBoundingClientRect();
                const before = e.clientY < r.top + r.height / 2;
                if (dropIndex(rows, drag.id, row.id, before) == null && drag.id !== row.id) return;
                e.preventDefault();
                if (drag.over !== row.id || drag.before !== before) setDrag({ ...drag, over: row.id, before });
              }}
              onDragLeave={() => drag?.over === row.id && setDrag({ ...drag, over: null })}
              onDrop={(e) => {
                e.preventDefault();
                if (drag) {
                  const index = dropIndex(rows, drag.id, row.id, drag.before);
                  if (index != null) void act("arrange.reorder", { id: drag.id, index });
                }
                setDrag(null);
              }}
              onDragEnd={() => setDrag(null)}
            >
              {row.group ? (
                <span
                  className="kdxp-twisty"
                  data-open={!folded.has(row.id) || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    fold(row);
                  }}
                >
                  <Glyph name="chevron" size={10} />
                </span>
              ) : (
                <span className="kdxp-twisty" />
              )}
              {renaming === row.id ? (
                <RenameField
                  name={row.name}
                  onDone={(name) => {
                    setRenaming(null);
                    list.current?.focus();
                    if (name != null && name.trim() && name.trim() !== row.name) void act("shape.rename", { id: row.id, name: name.trim() });
                  }}
                />
              ) : (
                <span className="kdxp-grow" title={row.name}>
                  {row.name}
                </span>
              )}
              <span className="kpxp-layer-tools">
                <IconButton
                  label={row.locked ? `Unlock ${row.name}` : `Lock ${row.name}`}
                  aria-pressed={row.locked}
                  data-on={row.locked || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    void act("shape.lock", { ids: [row.id], locked: !row.locked });
                  }}
                >
                  <LockGlyph locked={row.locked} />
                </IconButton>
                <IconButton
                  label={row.hidden ? `Show ${row.name}` : `Hide ${row.name}`}
                  data-on={row.hidden || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    visibility(row);
                  }}
                >
                  <Glyph name={row.hidden ? "eyeOff" : "eye"} />
                </IconButton>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RenameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(name);
  const done = useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      className="kpxp-rename"
      aria-label="Name"
      value={text}
      autoFocus
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(text)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(text);
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}

function LockGlyph({ locked }: { locked: boolean }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2.5" y="5.5" width="7" height="5" rx="1" {...p} />
      <path d={locked ? "M4 5.5V4a2 2 0 014 0v1.5" : "M4 5.5V4a2 2 0 013.9-.6"} {...p} />
    </svg>
  );
}

pane({ id: "selection", title: "Selection", side: "right", width: 260, component: SelectionPane });
