// Styles pane, Style Inspector and Clipboard pane (egui panes/side.rs, panes/inspector.rs).
import { useMemo, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand, useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, IconButton, Notice, PaneButton, PaneSection, Placeholder, SearchBox, pane, read, useLive } from "./kit";

interface StyleRow {
  id: string;
  name: string;
  type: "paragraph" | "character" | "linked" | "table" | string;
  builtIn: boolean;
  inGallery?: boolean;
  hidden?: boolean;
}

function Styles({ editor }: { editor: EditorController }) {
  const current = useEditorState((s) => s.format.style);
  const currentChar = useEditorState((s) => s.format.charStyle ?? null);
  const inspectorOn = useEditorState((s) => s.panes.includes("styleInspector"));
  const list = useLive(editor, () => read<StyleRow[]>(editor, "styles.manage", { sort: "alphabetical" }));
  const [filter, setFilter] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const rows = useMemo(
    () =>
      (list.data ?? [])
        .filter((s) => !s.hidden && s.type !== "table")
        .filter((s) => !filter || s.name.toLowerCase().includes(filter.toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [list.data, filter],
  );
  const isCurrent = (s: StyleRow) => s.id === current || s.name === current || (!!currentChar && (s.id === currentChar || s.name === currentChar));
  const currentName = (list.data ?? []).find((s) => s.id === current || s.name === current)?.name ?? current ?? "Normal";
  const act = async (id: string, params?: unknown) => {
    try {
      setProblem(null);
      setMenu(null);
      await engine(editor, id, params);
      list.reload();
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  return (
    <div>
      <p className="kdxp-placeholder" style={{ margin: "0 4px 8px" }}>
        Current style: <b style={{ color: "var(--kx-text)" }}>{currentName}</b>
      </p>
      <div className="kdxp-actions" style={{ marginTop: 0, marginBottom: 8 }}>
        <PaneButton onClick={() => editor.openDialog("newStyle")}>New Style…</PaneButton>
        <PaneButton onClick={() => void act("styles.updateToMatch", {})}>Update to Match</PaneButton>
        <PaneButton onClick={() => void act("format.clear", {})}>Clear</PaneButton>
        <PaneButton onClick={() => editor.openDialog("manageStyles")}>Manage Styles…</PaneButton>
        <PaneButton aria-pressed={inspectorOn} onClick={() => void editor.run("styles.inspector", { value: !inspectorOn })}>
          Style Inspector
        </PaneButton>
      </div>
      <SearchBox value={filter} onChange={setFilter} placeholder="Filter styles" />
      {(problem || list.error) && <Notice tone="bad">{problem ?? list.error}</Notice>}
      <div role="listbox" aria-label="Styles">
        {rows.map((s) => (
          <div key={s.id} style={{ position: "relative" }}>
            <button
              type="button"
              role="option"
              aria-selected={isCurrent(s)}
              className="kdxp-row"
              onClick={() => void act("para.style", { style: s.id })}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu(menu === s.id ? null : s.id);
              }}
            >
              <span className="kdxp-grow">{s.name}</span>
              <small aria-label={s.type === "character" ? "Character style" : s.type === "linked" ? "Linked style" : "Paragraph style"}>{s.type === "character" ? "a" : s.type === "linked" ? "¶a" : "¶"}</small>
            </button>
            {menu === s.id && (
              <div className="kdxp-card" role="menu" style={{ position: "absolute", right: 4, top: 26, zIndex: 3, padding: 4, boxShadow: "var(--kx-shadow-pop)" }} onMouseLeave={() => setMenu(null)}>
                <button type="button" role="menuitem" className="kdxp-row" onClick={() => (setMenu(null), editor.openDialog("modifyStyle", { style: s.id }))}>
                  Modify…
                </button>
                <button type="button" role="menuitem" className="kdxp-row" onClick={() => void act("styles.updateToMatch", { style: s.id })}>
                  Update to Match Selection
                </button>
                <button type="button" role="menuitem" className="kdxp-row" onClick={() => void act("styles.addToGallery", { style: s.id, value: !s.inGallery })}>
                  {s.inGallery ? "Remove from Style Gallery" : "Add to Style Gallery"}
                </button>
                <button type="button" role="menuitem" className="kdxp-row" disabled={s.builtIn} data-dim={s.builtIn || undefined} onClick={() => !s.builtIn && void act("styles.delete", { style: s.id })}>
                  Delete
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="kdxp-placeholder" style={{ margin: "10px 6px" }}>
        Right-click a style to modify, update or delete it.
      </p>
    </div>
  );
}

interface Level {
  style: string | null;
  styleName: string | null;
  direct: { prop: string; value: unknown }[];
}

function Inspector({ editor }: { editor: EditorController }) {
  const rev = useEditorState((s) => s.selection);
  const r = useLive(editor, () => read<{ paragraph: Level; character: Level }>(editor, "styles.inspect"), [rev], 60);
  const clear = async (level: string) => {
    await engine(editor, "styles.inspectorClear", { level }).catch((e) => editor.host.notify?.(errorText(e), "error"));
    r.reload();
  };
  if (r.error) return <Notice tone="bad">{r.error}</Notice>;
  if (!r.data) return null;
  const { paragraph: p, character: c } = r.data;
  const pd = describeProps(p.direct ?? []);
  const cd = describeProps(c.direct ?? []);
  const pStyle = p.styleName ?? p.style ?? "Normal";
  return (
    <div>
      <PaneSection title="Paragraph">
        <LevelRow caption="Style" value={pStyle} none={false} tip="Reset to Normal" disabled={(p.style ?? "Normal") === "Normal"} onClear={() => void clear("paragraphStyle")} />
        <LevelRow caption="Direct formatting" value={pd.length ? pd.join(", ") : "None"} none={!pd.length} tip="Clear Paragraph Formatting" disabled={!pd.length} onClear={() => void clear("paragraphFormatting")} />
      </PaneSection>
      <PaneSection title="Characters">
        <LevelRow caption="Style" value={c.styleName ?? "None"} none={!c.styleName} tip="Clear Character Style" disabled={!c.styleName} onClear={() => void clear("characterStyle")} />
        <LevelRow caption="Direct formatting" value={cd.length ? cd.join(", ") : "None"} none={!cd.length} tip="Clear Character Formatting" disabled={!cd.length} onClear={() => void clear("characterFormatting")} />
      </PaneSection>
      <div className="kdxp-actions">
        <PaneButton title="Clear All Formatting" onClick={() => void engine(editor, "format.clear", {}).then(r.reload, () => {})}>
          Clear All
        </PaneButton>
        <PaneButton onClick={() => void editor.run("view.stylesPane", { value: true })}>Styles Pane</PaneButton>
      </div>
    </div>
  );
}

function LevelRow({ caption, value, none, tip, disabled, onClear }: { caption: string; value: string; none: boolean; tip: string; disabled: boolean; onClear: () => void }) {
  return (
    <div className="kdxp-row" style={{ alignItems: "center" }}>
      <div className="kdxp-grow">
        <div style={{ color: "var(--kx-text-3)", fontSize: 11 }}>{caption}</div>
        <div style={{ color: none ? "var(--kx-text-3)" : undefined, whiteSpace: "normal" }}>{value}</div>
      </div>
      <IconButton label={tip} disabled={disabled} onClick={onClear}>
        <Glyph name="close" size={10} />
      </IconButton>
    </div>
  );
}

const LABELS: Record<string, string> = {
  font: "Font", size: "Size", bold: "Bold", italic: "Italic", underline: "Underline", underlineColor: "Underline color", strike: "Strikethrough",
  doubleStrike: "Double strikethrough", color: "Font color", highlight: "Highlight", shading: "Shading", vertAlign: "Position", caps: "All caps",
  smallCaps: "Small caps", hidden: "Hidden", spacing: "Character spacing", scale: "Scale", position: "Raised/lowered", outline: "Outline",
  shadow: "Shadow", emboss: "Emboss", engrave: "Engrave", align: "Alignment", indentLeft: "Left indent", indentRight: "Right indent",
  indentFirst: "First line", spaceBefore: "Space before", spaceAfter: "Space after", lineSpacing: "Line spacing",
  contextualSpacing: "Don't add space between paragraphs of the same style", mirrorIndents: "Mirror indents", keepNext: "Keep with next",
  keepLines: "Keep lines together", pageBreakBefore: "Page break before", widowControl: "Widow/Orphan control", outlineLevel: "Outline level",
  tabs: "Tabs", borders: "Borders", suppressHyphens: "Don't hyphenate", suppressLineNumbers: "Suppress line numbers", bidi: "Right-to-left",
  dropCap: "Drop cap", dropCapMargin: "In margin", dropCapDistance: "Distance from text", dropCapFont: "Font", style: "Style", numbering: "Numbering", lang: "Language",
};
const trim = (x: number) => String(Math.round((Number.isFinite(x) ? x : 0) * 100) / 100);
const hex = (v: unknown) => (Array.isArray(v) ? "#" + v.slice(0, 3).map((n) => Math.min(255, Number(n) || 0).toString(16).padStart(2, "0").toUpperCase()).join("") : "");
const words = (s: string) => s.slice(0, 64).replace(/^./, (c) => c.toUpperCase()).replace(/[A-Z]/g, (c, i) => (i ? " " + c.toLowerCase() : c));

/** Direct formatting in words (egui inspector `describe`). */
export function describeProps(list: { prop: string; value: unknown }[]): string[] {
  return list.slice(0, 64).map(({ prop, value: v }) => {
    const label = LABELS[prop] ?? prop;
    if (v === true) return label;
    if (v === false) return `Not ${label}`;
    let value: string;
    if (prop === "scale" && typeof v === "number") value = `${trim(v)}%`;
    else if (prop === "outlineLevel" && typeof v === "number") value = v >= 0 && v <= 8 ? `Level ${v + 1}` : "Body Text";
    else if (prop === "dropCapFont" && typeof v === "string") value = v;
    else if (prop === "dropCap" && typeof v === "number") value = `${v} lines`;
    else if (typeof v === "number") value = `${trim(v)} pt`;
    else if (prop === "align" && typeof v === "string") value = ({ center: "Centered", right: "Right", justify: "Justified", distribute: "Distributed" } as Record<string, string>)[v] ?? "Left";
    else if (prop === "color" && typeof v === "string") value = "Automatic";
    else if (prop === "color" && v && typeof v === "object") value = hex((v as { Rgb?: unknown }).Rgb);
    else if (Array.isArray(v) && prop !== "tabs") value = hex(v);
    else if (prop === "lineSpacing" && v && typeof v === "object") {
      const o = v as { value?: number; rule?: string };
      const x = o.value ?? 1;
      value = o.rule === "atLeast" ? `At least ${trim(x)} pt` : o.rule === "exactly" ? `Exactly ${trim(x)} pt` : `${trim(x)} lines`;
    } else if (typeof v === "string") value = words(v);
    else return label;
    return `${label}: ${value}`;
  });
}

interface Clip {
  index: number;
  preview: string;
  chars: number;
  objects: number;
}

function Clipboard({ editor }: { editor: EditorController }) {
  const items = useLive(editor, () => read<Clip[]>(editor, "edit.clipboardItems"));
  const list = items.data ?? [];
  const act = async (id: string, params?: unknown) => {
    await engine(editor, id, params).catch((e) => editor.host.notify?.(errorText(e), "error"));
    items.reload();
  };
  return (
    <div>
      <div className="kdxp-actions" style={{ marginTop: 0, marginBottom: 8 }}>
        <PaneButton disabled={!list.length} onClick={() => void act("edit.pasteAllClipboard", {})}>
          Paste All
        </PaneButton>
        <PaneButton disabled={!list.length} onClick={() => void act("edit.clearClipboard", {})}>
          Clear All
        </PaneButton>
      </div>
      {!list.length ? (
        <Placeholder>Nothing collected yet. Items you copy or cut appear here.</Placeholder>
      ) : (
        <p className="kdxp-placeholder" style={{ margin: "0 6px 8px" }}>
          Click an item to paste it.
        </p>
      )}
      {list.map((c) => (
        <div key={c.index} className="kdxp-card" style={{ display: "flex", gap: 6, padding: "6px 6px 6px 10px", cursor: "default" }}>
          <button type="button" className="kdxp-row" style={{ padding: 0, background: "transparent" }} title="Paste" onClick={() => void act("edit.pasteClipboardItem", { index: c.index })}>
            <span className="kdxp-grow" style={{ whiteSpace: "normal", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>
              {c.preview || "(picture or object)"}
            </span>
          </button>
          <IconButton label="Delete" onClick={() => void act("edit.deleteClipboardItem", { index: c.index })}>
            <Glyph name="trash" />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

pane({ id: "styles", title: "Styles", side: "right", width: 250, toggle: "view.stylesPane", component: Styles });
pane({ id: "styleInspector", title: "Style Inspector", side: "right", width: 240, toggle: "styles.inspector", component: Inspector });
pane({ id: "clipboard", title: "Clipboard", side: "left", width: 250, toggle: "edit.clipboardPane", component: Clipboard });
// Home › Styles' dialog launcher flips the engine flag without a value: show the pane from it.
registerUiCommand("styles.pane", async (editor) => {
  await engine(editor, "styles.pane");
  editor.togglePane("styles");
});
