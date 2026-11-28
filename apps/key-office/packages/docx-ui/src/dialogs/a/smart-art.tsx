// Insert › SmartArt (`insertSmartArt`): categories, layout tiles and the chosen layout's preview
// and description. OK (or a double-click) runs `insert.smartArt {layout}`.
import type { ReactNode } from "react";
import { useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { ListBox, Sheet } from "../shared";
import { useAccents } from "./insert-util";

export const LAYOUTS: { id: string; label: string; category: string; description: string }[] = [
  { id: "basicList", label: "Basic List", category: "List", description: "Shows items of equal weight as blocks in rows." },
  { id: "process", label: "Basic Process", category: "Process", description: "Shows steps in order, left to right, with arrows between them." },
  { id: "cycle", label: "Basic Cycle", category: "Cycle", description: "Shows steps that repeat, around a circle." },
  { id: "hierarchy", label: "Hierarchy", category: "Hierarchy", description: "Shows a tree: each item below the item it belongs to." },
  { id: "pyramid", label: "Basic Pyramid", category: "Pyramid", description: "Shows parts that build on each other, largest at the bottom." },
  { id: "radial", label: "Basic Radial", category: "Relationship", description: "Shows items around a central idea: the first item is the centre." },
  { id: "matrix", label: "Basic Matrix", category: "Matrix", description: "Shows parts of a whole as quadrants." },
  { id: "venn", label: "Basic Venn", category: "Relationship", description: "Shows overlapping ideas as overlapping circles." },
];
const CATEGORIES = ["All", "List", "Process", "Cycle", "Hierarchy", "Relationship", "Matrix", "Pyramid"];

/** A layout's sample in its default colours (accent 1), as the egui picker draws it. */
export function DiagramSample({ layout, accent, size = 120 }: { layout: string; accent: string; size?: number }) {
  const pad = size * 0.08;
  const s = size - 2 * pad;
  const at = (x: number, y: number): [number, number] => [pad + x * s, pad + y * s];
  const out: ReactNode[] = [];
  const block = (x0: number, y0: number, x1: number, y1: number, k: string, round = 0) => {
    const [ax, ay] = at(x0, y0);
    const [bx, by] = at(x1, y1);
    out.push(<rect key={k} x={ax} y={ay} width={bx - ax} height={by - ay} rx={round} fill={accent} />);
  };
  const seg = (a: [number, number], b: [number, number], k: string) => out.push(<line key={k} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="kdx-diagram-line" />);
  const c = at(0.5, 0.5);
  switch (layout) {
    case "basicList":
      [[0, 0.18], [0.35, 0.18], [0.7, 0.18], [0.175, 0.55], [0.525, 0.55]].forEach(([x, y], k) => block(x, y, x + 0.3, y + 0.27, `b${k}`));
      break;
    case "process":
      for (let k = 0; k < 3; k++) {
        const x = k * 0.37;
        block(x, 0.36, x + 0.26, 0.64, `b${k}`, 3);
        if (k < 2) {
          const ax = x + 0.285;
          out.push(<polygon key={`a${k}`} points={[at(ax, 0.45), at(ax + 0.06, 0.5), at(ax, 0.55)].map((p) => p.join(",")).join(" ")} fill={accent} opacity={0.6} />);
        }
      }
      break;
    case "cycle":
      out.push(<circle key="ring" cx={c[0]} cy={c[1]} r={s * 0.34} className="kdx-diagram-line" />);
      for (let k = 0; k < 5; k++) {
        const a = ((-90 + 72 * k) * Math.PI) / 180;
        out.push(<circle key={k} cx={c[0] + Math.cos(a) * s * 0.34} cy={c[1] + Math.sin(a) * s * 0.34} r={s * 0.12} fill={accent} />);
      }
      break;
    case "hierarchy":
      seg(at(0.5, 0.3), at(0.5, 0.45), "l0");
      seg(at(0.17, 0.45), at(0.83, 0.45), "l1");
      [0.17, 0.5, 0.83].forEach((x, k) => seg(at(x, 0.45), at(x, 0.6), `l${k + 2}`));
      block(0.33, 0.08, 0.67, 0.3, "top", 3);
      [0.02, 0.35, 0.68].forEach((x, k) => block(x, 0.6, x + 0.3, 0.82, `c${k}`, 3));
      break;
    case "pyramid": {
      const hw = (y: number) => (0.45 * (y - 0.05)) / 0.9;
      [[0.05, 0.37], [0.37, 0.66], [0.66, 0.95]].forEach(([y0, y1], k) => {
        const pts = k === 0 ? [at(0.5, y0), at(0.5 + hw(y1), y1), at(0.5 - hw(y1), y1)] : [at(0.5 - hw(y0), y0), at(0.5 + hw(y0), y0), at(0.5 + hw(y1), y1), at(0.5 - hw(y1), y1)];
        out.push(<polygon key={k} points={pts.map((p) => p.join(",")).join(" ")} fill={accent} className="kdx-diagram-line" style={{ fill: accent }} />);
      });
      break;
    }
    case "radial": {
      const spokes = [0, 1, 2, 3].map((k) => {
        const a = ((-90 + 90 * k) * Math.PI) / 180;
        return [c[0] + Math.cos(a) * s * 0.36, c[1] + Math.sin(a) * s * 0.36] as [number, number];
      });
      spokes.forEach((q, k) => seg(c, q, `s${k}`));
      out.push(<circle key="hub" cx={c[0]} cy={c[1]} r={s * 0.17} fill={accent} />);
      spokes.forEach((q, k) => out.push(<circle key={`n${k}`} cx={q[0]} cy={q[1]} r={s * 0.12} fill={accent} />));
      break;
    }
    case "matrix":
      for (let k = 0; k < 4; k++) {
        const x = (k % 2) * 0.5 + 0.03;
        const y = Math.floor(k / 2) * 0.5 + 0.03;
        block(x, y, x + 0.44, y + 0.44, `m${k}`, 3);
      }
      break;
    case "venn":
      for (let k = 0; k < 3; k++) {
        const a = ((-90 + 120 * k) * Math.PI) / 180;
        out.push(<circle key={k} cx={c[0] + Math.cos(a) * s * 0.15} cy={c[1] + Math.sin(a) * s * 0.15} r={s * 0.3} fill={accent} fillOpacity={0.5} stroke={accent} strokeWidth={1} />);
      }
      break;
  }
  return (
    <svg className="kdx-diagram-sample" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {out}
    </svg>
  );
}

const SmartArtDialog: DialogComponent = ({ editor, close }) => {
  const accent = useAccents(editor)[0];
  const [category, setCategory] = useState("All");
  const [layout, setLayout] = useState("basicList");
  const shown = LAYOUTS.filter((l) => category === "All" || l.category === category);
  const current = LAYOUTS.find((l) => l.id === layout) ?? LAYOUTS[0];
  const ok = async (id = layout) => {
    await editor.run("insert.smartArt", { layout: id });
    close();
  };
  return (
    <Sheet title="Insert Diagram" width={760} presentation="window" onOk={() => ok()} close={close} name="insertSmartArt">
      <div className="kdx-smartart">
        <ListBox
          label="Categories"
          height={320}
          items={CATEGORIES.map((c) => ({ value: c, label: c }))}
          value={category}
          onChange={(c) => {
            setCategory(c);
            const list = LAYOUTS.filter((l) => c === "All" || l.category === c);
            if (!list.some((l) => l.id === layout) && list[0]) setLayout(list[0].id);
          }}
        />
        <div className="kdx-choices kdx-choices-3" role="listbox" aria-label="Layouts" style={{ alignContent: "start" }}>
          {shown.map((l) => (
            <button key={l.id} type="button" role="option" className="kdx-choice" aria-selected={l.id === layout} aria-pressed={l.id === layout} onClick={() => setLayout(l.id)} onDoubleClick={() => void ok(l.id)}>
              <DiagramSample layout={l.id} accent={accent} size={96} />
              {l.label}
            </button>
          ))}
        </div>
        <div className="kdx-smartart-detail">
          <div className="kdx-sample-box">
            <DiagramSample layout={current.id} accent={accent} size={180} />
          </div>
          <strong>{current.label}</strong>
          <p>{current.description}</p>
        </div>
      </div>
    </Sheet>
  );
};

registerDialog("insertSmartArt", SmartArtDialog);
