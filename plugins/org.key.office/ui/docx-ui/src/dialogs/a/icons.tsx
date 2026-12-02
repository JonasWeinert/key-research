// Insert › Icons (`icons`): the engine's icon library with a search box and category filter; Insert
// (or a double-click) runs `insert.icon {id}`.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, errorText, obj, query, Sheet, str, TextInput } from "../shared";
import { runForValue } from "./insert-util";

interface Icon {
  id: string;
  name: string;
  category: string;
  keywords: string[];
  /** Flattened subpaths on the 24-unit grid, when the host sends them (`icons.list`). */
  pieces?: { points: [number, number][]; closed: boolean; fill: boolean }[];
}

const CATEGORIES = ["Arrows", "Communication", "Office", "People", "Nature", "Weather", "Shapes", "Symbols", "Technology", "Transport"];

function parseIcons(v: unknown): Icon[] {
  const list = Array.isArray(v) ? v : arr(obj(v).icons);
  return list.map((x) => {
    const o = obj(x);
    return {
      id: str(o.id),
      name: str(o.name),
      category: str(o.category),
      keywords: arr(o.keywords).map((k) => str(k)),
      pieces: Array.isArray(o.pieces)
        ? o.pieces.map((p) => {
            const q = obj(p);
            return { points: arr(q.points).map((pt) => arr(pt).map(Number) as [number, number]), closed: q.closed === true, fill: q.fill === true };
          })
        : undefined,
    };
  }).filter((i) => i.id);
}

/** The engine's search: every word matches the name, the category or a keyword. */
export function iconMatches(icon: Icon, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((w) => icon.name.toLowerCase().includes(w) || icon.category.toLowerCase().includes(w) || icon.keywords.some((k) => k.includes(w)));
}

function Glyph({ icon }: { icon: Icon }) {
  if (!icon.pieces?.length) return <span className="kdx-icon-glyph" aria-hidden="true" />;
  return (
    <svg className="kdx-icon-glyph" viewBox="0 0 24 24" aria-hidden="true">
      {icon.pieces.map((p, i) => {
        const d = p.points.map(([x, y], k) => `${k ? "L" : "M"}${x} ${y}`).join(" ") + (p.closed ? " Z" : "");
        return <path key={i} d={d} data-fill={p.fill || undefined} />;
      })}
    </svg>
  );
}

const IconsDialog: DialogComponent = ({ editor, close }) => {
  const [icons, setIcons] = useState<Icon[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        setIcons(parseIcons(await query(editor, "icons.list")));
      } catch {
        try {
          // `insert.icon` without an id lists the library (its dialog request is dropped).
          setIcons(parseIcons(await runForValue(editor, "insert.icon", {})));
        } catch (e) {
          setError(errorText(e));
        }
      }
    })();
  }, [editor]);
  const shown = useMemo(() => icons.filter((i) => (!category || i.category === category) && iconMatches(i, search)), [icons, category, search]);
  const insert = async (id = picked) => {
    if (!id) return;
    await editor.run("insert.icon", { id });
    close();
  };
  return (
    <Sheet title="Icons" width={680} presentation="window" onOk={() => insert()} okLabel="Insert" okDisabled={!picked} close={close} error={error} name="icons">
      <div style={{ marginTop: 12 }}>
        <TextInput value={search} onChange={setSearch} placeholder="Search icons" label="Search icons" autoFocus />
        <div className="kdx-chips" role="group" aria-label="Categories">
          <button type="button" aria-pressed={category === null} onClick={() => setCategory(null)}>
            All
          </button>
          {CATEGORIES.map((c) => (
            <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}>
              {c}
            </button>
          ))}
        </div>
      </div>
      <div className="kdx-icon-grid" role="listbox" aria-label="Icons" style={{ marginTop: 10 }}>
        {shown.map((i) => (
          <button key={i.id} type="button" role="option" className="kdx-choice" title={i.name} aria-selected={i.id === picked} aria-pressed={i.id === picked} onClick={() => setPicked(i.id)} onDoubleClick={() => void insert(i.id)}>
            <Glyph icon={i} />
            <span className="kdx-icon-name">{i.name}</span>
          </button>
        ))}
        {icons.length > 0 && shown.length === 0 && <p className="kdx-muted">No icons match your search.</p>}
      </div>
    </Sheet>
  );
};

registerDialog("icons", IconsDialog);
