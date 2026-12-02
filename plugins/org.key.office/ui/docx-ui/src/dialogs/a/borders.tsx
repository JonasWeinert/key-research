// Borders and Shading (Home › Paragraph › Borders ▾ › Borders and Shading…; Design › Page Borders).
// Port of egui's BordersForm (dialogs_para.rs): tabs Borders / Page Border / Shading, opened on
// `borders`, `pageBorders` or `shading`. OK runs, as one undo step, only the parts that changed:
// `para.borders {sides}` or `format.set {props: {border}}` (Apply to: Text), `design.pageBorders
// {sides, applyTo}`, and `para.shading {color, paragraph: true}` or `format.shading {color}`.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { bareHex, Check, ColorInput, Field, fromEngineColor, num, obj, query, Radios, runSteps, Section, Select, Sheet, str } from "../shared";

type Setting = "none" | "box" | "shadow" | "threeD" | "custom";
/** Top, bottom, left, right, between. */
type Sides = [boolean, boolean, boolean, boolean, boolean];
const [TOP, BOTTOM, LEFT, RIGHT, BETWEEN] = [0, 1, 2, 3, 4];
const SIDE_KEYS = ["top", "bottom", "left", "right", "between"] as const;

export interface LineForm {
  setting: Setting;
  style: string;
  /** `#RRGGBB` or "auto". */
  color: string;
  width: number;
  sides: Sides;
}

const STYLES: [string, string][] = [
  ["single", "Single"],
  ["dotted", "Dotted"],
  ["dashed", "Dashed"],
  ["dotDash", "Dot dash"],
  ["double", "Double"],
  ["triple", "Triple"],
  ["thick", "Thick"],
  ["wave", "Wave"],
];
const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];

interface Border {
  style: string;
  width: number;
  color: string;
}
function readBorder(v: unknown): Border | null {
  const b = obj(v);
  const style = str(b.style);
  const width = num(b.width, 0) ?? 0;
  if (!style || style === "none" || width <= 0) return null;
  return { style, width, color: fromEngineColor(b.color) };
}

/** egui's LineForm::read: the setting a border set stands for. */
export function readLines(v: unknown): LineForm {
  const b = obj(v);
  const s = [readBorder(b.top), readBorder(b.bottom), readBorder(b.left), readBorder(b.right), readBorder(b.between)];
  const on = s.map((x) => x !== null) as Sides;
  const first = s.find((x) => x) ?? null;
  const w = (i: number) => s[i]?.width ?? 0;
  const four = on[TOP] && on[BOTTOM] && on[LEFT] && on[RIGHT] && !on[BETWEEN];
  let setting: Setting = "custom";
  if (!first) setting = "none";
  else if (four && w(TOP) === w(LEFT) && w(BOTTOM) === w(RIGHT) && w(BOTTOM) > w(TOP)) setting = "shadow";
  else if (four && w(TOP) === w(LEFT) && w(BOTTOM) === w(RIGHT) && w(TOP) > w(BOTTOM)) setting = "threeD";
  else if (four && w(TOP) === w(BOTTOM) && w(LEFT) === w(RIGHT) && w(TOP) === w(LEFT)) setting = "box";
  const width = setting === "shadow" ? w(TOP) : setting === "threeD" ? w(BOTTOM) : first?.width ?? 0.5;
  return { setting, style: STYLES.some(([k]) => k === first?.style) ? first!.style : "single", color: first?.color || "auto", width: width > 0 ? width : 0.5, sides: on };
}

function applySetting(l: LineForm, s: Setting): LineForm {
  const four: Sides = [true, true, true, true, false];
  if (s === "none") return { ...l, setting: s, sides: [false, false, false, false, false] };
  if (s === "custom") return { ...l, setting: s, sides: l.sides.some(Boolean) ? l.sides : four };
  return { ...l, setting: s, sides: four };
}
function toggle(l: LineForm, side: number): LineForm {
  const sides = [...l.sides] as Sides;
  sides[side] = !sides[side];
  return { ...l, sides, setting: sides.some(Boolean) ? "custom" : "none" };
}
function sideWidth(l: LineForm, side: number): number {
  const heavy = (l.setting === "shadow" && (side === BOTTOM || side === RIGHT)) || (l.setting === "threeD" && (side === TOP || side === LEFT));
  const w = Math.min(6, Math.max(0.25, l.width));
  return heavy ? Math.min(6, w * 2) : w;
}
/** `sides` of `para.borders` / `design.pageBorders`. */
export function sidesParam(l: LineForm, between = true): Record<string, unknown> {
  const m: Record<string, unknown> = {};
  SIDE_KEYS.forEach((k, i) => {
    if (!l.sides[i] || (i === BETWEEN && !between)) return;
    const side: Record<string, unknown> = { style: l.style, width: sideWidth(l, i) };
    if (l.color.startsWith("#")) side.color = bareHex(l.color);
    m[k] = side;
  });
  return m;
}

interface Form {
  tab: "borders" | "page" | "shading";
  para: LineForm;
  toText: boolean;
  page: LineForm;
  wholeDoc: boolean;
  /** `#RRGGBB` or "none". */
  fill: string;
  fillToText: boolean;
}

export function bordersCommands(f: Form, b: Form): [string, unknown][] {
  const out: [string, unknown][] = [];
  const eq = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  if (!eq(f.para, b.para) || f.toText !== b.toText) {
    if (f.toText) {
      const first = [TOP, LEFT, BOTTOM, RIGHT].find((i) => f.para.sides[i]);
      const border =
        first === undefined
          ? { style: "none", width: 0, color: null, space: 0 }
          : { style: f.para.style, width: sideWidth(f.para, first), color: f.para.color.startsWith("#") ? bareHex(f.para.color) : null, space: 0 };
      out.push(["format.set", { props: { border } }]);
    } else out.push(["para.borders", { sides: sidesParam(f.para) }]);
  }
  if (!eq(f.page, b.page) || f.wholeDoc !== b.wholeDoc) out.push(["design.pageBorders", { sides: sidesParam(f.page, false), applyTo: f.wholeDoc ? "document" : "section" }]);
  if (f.fill !== b.fill || f.fillToText !== b.fillToText) {
    const color = f.fill.startsWith("#") ? bareHex(f.fill) : null;
    out.push(f.fillToText ? ["format.shading", { color }] : ["para.shading", { color, paragraph: true }]);
  }
  return out;
}

const dash: Record<string, string | undefined> = { dotted: "1 2", dashed: "4 2", dotDash: "4 2 1 2" };

/** The sample with clickable edges (Word's preview diagram). `area`: paragraph (with Between), text, or page. */
function EdgePicker({ l, area, fill, onToggle }: { l: LineForm; area: "paragraph" | "text" | "page"; fill?: string; onToggle?: (side: number) => void }) {
  const W = 150, H = area === "page" ? 190 : 130;
  const pad = 18;
  const x0 = pad, y0 = pad, x1 = W - pad, y1 = H - pad;
  const ink = "var(--kdx-paper-ink)";
  const color = l.color.startsWith("#") ? l.color : ink;
  const line = (i: number, x: number, y: number, x2: number, y2: number) =>
    l.sides[i] && (
      <line key={i} x1={x} y1={y} x2={x2} y2={y2} stroke={color} strokeWidth={Math.max(1, sideWidth(l, i) * 1.4)} strokeDasharray={dash[l.style]} strokeLinecap="square" />
    );
  const hit = (i: number, x: number, y: number, w: number, h: number) =>
    onToggle && <rect key={"h" + i} x={x} y={y} width={w} height={h} fill="transparent" style={{ cursor: "pointer" }} onClick={() => onToggle(i)} />;
  const midY = (y0 + y1) / 2;
  const greys = (top: number, bottom: number) =>
    Array.from({ length: Math.max(0, Math.floor((bottom - top - 6) / 7)) }, (_, k) => <rect key={k} x={x0 + 8} y={top + 6 + k * 7} width={x1 - x0 - 16} height={3} rx={1.5} fill="var(--kdx-paper-grey)" />);
  return (
    <div className="kdx-edge-picker">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Preview" style={{ background: "var(--kdx-paper)", borderRadius: 6, boxShadow: "inset 0 0 0 0.5px var(--kx-line-strong)" }}>
        {fill?.startsWith("#") && <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={fill} />}
        {area === "text" ? (
          <text x={W / 2} y={H / 2} textAnchor="middle" dominantBaseline="central" fontSize={13} fill={ink}>
            Text sample
          </text>
        ) : area === "paragraph" ? (
          <>
            {greys(y0, midY - 4)}
            {greys(midY + 4, y1)}
          </>
        ) : (
          greys(y0 + 6, y1 - 6)
        )}
        {line(TOP, x0, y0, x1, y0)}
        {line(BOTTOM, x0, y1, x1, y1)}
        {line(LEFT, x0, y0, x0, y1)}
        {line(RIGHT, x1, y0, x1, y1)}
        {area === "paragraph" && line(BETWEEN, x0, midY, x1, midY)}
        {hit(TOP, x0, 0, x1 - x0, pad + 4)}
        {hit(BOTTOM, x0, y1 - 4, x1 - x0, pad + 4)}
        {hit(LEFT, 0, y0, pad + 4, y1 - y0)}
        {hit(RIGHT, x1 - 4, y0, pad + 4, y1 - y0)}
        {area === "paragraph" && hit(BETWEEN, x0 + 8, midY - 6, x1 - x0 - 16, 12)}
      </svg>
      {onToggle && (
        <div className="kdx-inline" style={{ marginTop: 6 }}>
          {(["Top", "Bottom", "Left", "Right", ...(area === "paragraph" ? ["Between"] : [])] as string[]).map((name, i) => (
            <Check key={name} checked={l.sides[i]} onChange={() => onToggle(i)} label={name} />
          ))}
        </div>
      )}
    </div>
  );
}

function Lines({ l, set, area, fill }: { l: LineForm; set: (l: LineForm) => void; area: "paragraph" | "text" | "page"; fill?: string }) {
  return (
    <div className="kdx-columns" style={{ gridTemplateColumns: "auto 1fr auto", marginTop: 14 }}>
      <Section title="Setting">
        <div className="kdx-pad">
          <Radios<Setting>
            value={l.setting}
            onChange={(s) => set(applySetting(l, s))}
            options={[
              ["none", "None"],
              ["box", "Box"],
              ["shadow", "Shadow"],
              ["threeD", "3-D"],
              ["custom", "Custom"],
            ]}
          />
        </div>
      </Section>
      <div className="kdx-stack" style={{ marginTop: 14 }}>
        <Field label="Style">
          <Select value={l.style} options={STYLES} onChange={(style) => set({ ...l, style })} label="Style" />
        </Field>
        <Field label="Color">
          <ColorInput value={l.color} onChange={(color) => set({ ...l, color })} empty="auto" label="Border color" />
        </Field>
        <Field label="Width">
          <Select<number> value={WIDTHS.includes(l.width) ? l.width : null} options={WIDTHS.map((w) => [w, `${w} pt`] as [number, string])} onChange={(width) => set({ ...l, width })} label="Width" />
        </Field>
      </div>
      <Section title="Preview">
        <div className="kdx-pad">
          <EdgePicker l={l} area={area} fill={fill} onToggle={(i) => set(toggle(l, i))} />
        </div>
      </Section>
    </div>
  );
}

const TAB_OF: Record<string, Form["tab"]> = { borders: "borders", pageBorders: "page", shading: "shading" };

const BordersDialog: DialogComponent = ({ editor, props, close }) => {
  const [basis, setBasis] = useState<Form | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const [rp, sect] = await Promise.all([query(editor, "para.state").then(obj), query(editor, "page.setup").then(obj).catch(() => ({}) as Record<string, unknown>)]);
      const page = readLines(sect.pageBorders);
      page.sides[BETWEEN] = false;
      const form: Form = {
        tab: TAB_OF[str(props?.name) || str(props?.id)] ?? (str(props?.tab) as Form["tab"]) ?? "borders",
        para: readLines(rp.borders),
        toText: false,
        page,
        wholeDoc: true,
        fill: fromEngineColor(rp.shading) || "none",
        fillToText: false,
      };
      if (!form.tab) form.tab = "borders";
      if (live) (setBasis(form), setF(form));
    })().catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (p: Partial<Form>) => setF((x) => (x ? { ...x, ...p } : x));
  const commands = useMemo(() => (f && basis ? bordersCommands(f, basis) : []), [f, basis]);
  const ok = async () => {
    await runSteps(editor, commands);
    close();
  };
  return (
    <Sheet
      title="Borders and Shading"
      width={620}
      tabs={[
        { id: "borders", label: "Borders" },
        { id: "page", label: "Page Border" },
        { id: "shading", label: "Shading" },
      ]}
      tab={f?.tab ?? "borders"}
      onTab={(tab) => set({ tab: tab as Form["tab"] })}
      onOk={ok}
      okDisabled={!f}
      close={close}
      error={error}
      name="borders"
    >
      {f && f.tab === "borders" && (
        <>
          <Lines l={f.para} set={(para) => set({ para })} area={f.toText ? "text" : "paragraph"} fill={f.fill} />
          <ApplyTo value={f.toText} onChange={(toText) => set({ toText })} first="Paragraph" second="Text" />
        </>
      )}
      {f && f.tab === "page" && (
        <>
          <Lines l={f.page} set={(page) => set({ page })} area="page" />
          <ApplyTo value={f.wholeDoc} onChange={(wholeDoc) => set({ wholeDoc })} first="This section" second="Whole document" />
        </>
      )}
      {f && f.tab === "shading" && (
        <>
          <div className="kdx-columns" style={{ marginTop: 14 }}>
            <Field label="Fill">
              <ColorInput value={f.fill} onChange={(fill) => set({ fill })} empty="none" label="Fill" />
            </Field>
            <Section title="Preview">
              <div className="kdx-pad">
                <EdgePicker l={{ ...f.para, sides: [false, false, false, false, false] }} area={f.fillToText ? "text" : "paragraph"} fill={f.fill} />
              </div>
            </Section>
          </div>
          <ApplyTo value={f.fillToText} onChange={(fillToText) => set({ fillToText })} first="Paragraph" second="Text" />
        </>
      )}
    </Sheet>
  );
};

function ApplyTo({ value, onChange, first, second }: { value: boolean; onChange: (v: boolean) => void; first: string; second: string }) {
  return (
    <Section title="Apply to">
      <div className="kdx-pad">
        <Radios<number> row value={value ? 1 : 0} onChange={(v) => onChange(v === 1)} options={[[0, first], [1, second]]} />
      </div>
    </Section>
  );
}

registerDialog("borders", BordersDialog);
registerDialog("pageBorders", (p) => <BordersDialog {...p} props={{ ...p.props, name: "pageBorders" }} />);
registerDialog("shading", (p) => <BordersDialog {...p} props={{ ...p.props, name: "shading" }} />);
