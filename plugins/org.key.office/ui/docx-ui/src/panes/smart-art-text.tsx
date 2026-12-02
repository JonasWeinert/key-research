// SmartArt Text Pane (egui dialogs_smart_art.rs `text_pane`): one row per item, indented by level.
// An edited row writes the graphic when it is left or Enter is pressed (one undo step per row);
// Enter adds an item after it, Tab demotes and Shift+Tab promotes, as Word's Text Pane does.
import "./format-shape.css";
import { useEffect, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { query } from "../dialogs/b/kit";
import { ColorInput, DEFAULT_THEME, normalizeHex } from "../dialogs/shared";
import { themeColors } from "./selected-object";
import { Notice, pane, PaneButton, Placeholder, useLive } from "./kit";

/** What the host reports for the selected graphic (`query {name: "smartArt.selected"}`); `styleColor` is added here. */
export interface SmartArtItems {
  items: { text: string; level: number; color: string | null; styleColor?: string | null }[];
  layout?: string;
  /** "accent1"…"accent6" or "colorful". */
  colors?: string;
}

/** The theme accent (1–6) the graphic's style gives item `i`, or none (doc `SmartArtSpec::style_accent`). */
function styleAccent(g: SmartArtItems, i: number): number | null {
  const it = g.items[i];
  if (!it) return null;
  const accent = (n: number) => (g.colors === "colorful" ? (n % 6) + 1 : Number(/^accent([1-6])$/.exec(g.colors ?? "")?.[1] ?? 1));
  const tops = () => g.items.slice(0, i).filter((o) => o.level === 0).length;
  if (g.layout === "hierarchy") return accent(i);
  if (g.layout === "radial") {
    if (i === 0) return accent(0);
    const parents: (number | null)[] = [];
    const last: number[] = [];
    g.items.forEach((o, j) => {
      last.length = Math.min(last.length, o.level);
      parents.push(o.level === 0 ? null : (last[last.length - 1] ?? null));
      last.push(j);
    });
    const spoke = (j: number) => j > 0 && (parents[j] === 0 || parents[j] === null);
    if (!spoke(i)) return null;
    let n = 0;
    for (let j = 1; j < i; j++) if (spoke(j)) n++;
    return accent(n + 1);
  }
  return it.level === 0 ? accent(tops()) : null;
}

async function loadSmartArt(editor: EditorController): Promise<SmartArtItems | null> {
  const g = await query<SmartArtItems | null>(editor, "smartArt.selected");
  if (!g) return null;
  const theme = await themeColors(editor);
  return {
    ...g,
    items: g.items.map((it, i) => {
      if (it.styleColor !== undefined) return it;
      const n = styleAccent(g, i);
      return { ...it, styleColor: n == null ? undefined : (theme[3 + n] ?? DEFAULT_THEME[3 + n] ?? "#4472C4").replace("#", "") };
    }),
  };
}

const MAX_ITEMS = 100;

/** The items below `i` (deeper level, until the next item at its level or above). */
function descendants(items: SmartArtItems["items"], i: number): [number, number] {
  const level = items[i]?.level ?? 0;
  let end = i + 1;
  while (end < items.length && items[end]!.level > level) end++;
  return [i + 1, end];
}
const itemsParam = (items: SmartArtItems["items"]) => ({ items: items.map((it) => ({ text: it.text, level: it.level, color: it.color ? normalizeHex(it.color)!.slice(1) : null })) });

function SmartArtText({ editor }: { editor: EditorController }) {
  const selectionKey = useEditorState((s) => JSON.stringify(s.selection.handles ?? null));
  const { data, error, reload } = useLive<SmartArtItems | null>(editor, () => loadSmartArt(editor), [selectionKey]);
  const [current, setCurrent] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const focusNext = useRef<number | null>(null);
  const rows = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (focusNext.current != null) {
      rows.current[focusNext.current]?.focus();
      focusNext.current = null;
    }
  });
  const run = async (id: string, params: unknown) => {
    try {
      setFailure(null);
      const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
      editor.apply(patch);
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      reload();
    }
  };
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data === undefined) return null;
  if (!data) return <Placeholder>Select a SmartArt graphic to edit its text.</Placeholder>;
  const items = data.items;
  const commit = async (i: number) => {
    const text = drafts[i];
    if (text === undefined) return;
    setDrafts(({ [i]: _, ...rest }) => rest);
    if (text !== items[i]?.text) await run("smartArt.items", itemsParam(items.map((it, j) => (j === i ? { ...it, text } : it))));
  };
  const add = async (after: number | null) => {
    if (items.length >= MAX_ITEMS) return;
    if (after != null) await commit(after);
    if (await run("smartArt.addShape", after == null ? {} : { after })) {
      const next = after == null ? items.length : descendants(items, after)[1];
      setCurrent(next);
      focusNext.current = next;
    }
  };
  const index = current != null && current < items.length ? current : null;
  const remove = async () => {
    if (index == null || items.length <= 1) return;
    const [from, to] = descendants(items, index);
    const rest = items.map((it, j) => (j >= from && j < to ? { ...it, level: Math.max(0, it.level - 1) } : it)).filter((_, j) => j !== index);
    if (await run("smartArt.items", itemsParam(rest))) setCurrent(index > 0 ? index - 1 : null);
  };
  return (
    <div>
      {failure && <Notice tone="bad">{failure}</Notice>}
      <p className="kdxp-shape-hint">One line per item. Enter adds an item; Tab and Shift-Tab change its level.</p>
      <div className="kdxp-shape-items">
        {items.map((it, i) => (
          <div key={i} className="kdxp-shape-item" data-current={i === index || undefined} style={{ paddingLeft: it.level * 16 }}>
            <input
              ref={(el) => void (rows.current[i] = el)}
              aria-label={`Text Pane ${i + 1}`}
              value={drafts[i] ?? it.text}
              spellCheck
              onFocus={() => setCurrent(i)}
              onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
              onBlur={() => void commit(i)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void add(i);
                } else if (e.key === "Tab") {
                  e.preventDefault();
                  void commit(i).then(() => run(e.shiftKey ? "smartArt.promote" : "smartArt.demote", { index: i })).then(() => (focusNext.current = i));
                } else if (e.key === "Escape") {
                  setDrafts(({ [i]: _, ...rest }) => rest);
                }
              }}
            />
            {it.styleColor !== undefined && (
              <ColorInput
                compact
                value={it.color ? (normalizeHex(it.color) ?? "auto") : "auto"}
                empty="auto"
                emptyLabel="Style Color"
                autoColor={it.styleColor ? (normalizeHex(it.styleColor) ?? "#4472C4") : "#4472C4"}
                label={it.text ? `Shape color: ${it.text}` : `Shape color (${i + 1})`}
                onChange={(c) => void run("smartArt.itemColor", c.startsWith("#") ? { index: i, color: c.slice(1) } : { index: i })}
              />
            )}
          </div>
        ))}
      </div>
      <div className="kdxp-actions">
        <PaneButton disabled={items.length >= MAX_ITEMS} onClick={() => void add(index)}>
          Add
        </PaneButton>
        <PaneButton onClick={() => void run("smartArt.promote", index == null ? {} : { index })}>Promote</PaneButton>
        <PaneButton onClick={() => void run("smartArt.demote", index == null ? {} : { index })}>Demote</PaneButton>
        <PaneButton disabled={index == null || items.length <= 1} onClick={() => void remove()}>
          Remove
        </PaneButton>
      </div>
    </div>
  );
}

pane({ id: "smartArtText", title: "Text Pane", side: "left", toggle: "smartArt.textPane", width: 250, component: SmartArtText });
