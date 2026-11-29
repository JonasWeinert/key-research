// Tabs (Paragraph › Tabs…, or `para.tabs` without settings). Port of egui's Tabs dialog
// (dialogs_para.rs): the caret paragraph's stops (`para.state` tabs, without Clear marks) and the
// document's default interval (`doc.settings` defaultTab). OK runs one `para.tabs` with what changed:
// `set` (new or changed stops), `clear` (positions cleared), `clearAll`, `default`.
// Child mode (style forms): `onResult` answers `{tabs}` (the full stop list) and `{default}`.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, Button, Field, formatLength, ListBox, MeasureInput, num, obj, query, Radios, Section, Sheet, str } from "../shared";

export type TabAlign = "left" | "center" | "right" | "decimal" | "bar";
export type TabLeader = "none" | "dot" | "hyphen" | "underscore" | "middleDot";
export interface TabStop {
  pos: number;
  align: TabAlign;
  leader: TabLeader;
}

const MAX_STOPS = 64;
const same = (a: TabStop, b: TabStop) => Math.abs(a.pos - b.pos) < 1e-3 && a.align === b.align && a.leader === b.leader;

/** `para.tabs` params for what changed, or null. */
export function tabsParams(basis: TabStop[], defaultBasis: number, stops: TabStop[], cleared: number[], interval: number): Record<string, unknown> | null {
  const v: Record<string, unknown> = {};
  if (stops.length === 0 && basis.length > 0) v.clearAll = true;
  else {
    const set = stops.filter((t) => !basis.some((b) => same(b, t)));
    if (set.length) v.set = set;
    if (cleared.length) v.clear = cleared;
  }
  if (Math.abs(interval - defaultBasis) > 1e-4) v.default = interval;
  return Object.keys(v).length ? v : null;
}

export function readStops(rp: Record<string, unknown>): TabStop[] {
  return arr(rp.tabs)
    .map(obj)
    .filter((t) => str(t.align, "left") !== "clear" && Number.isFinite(num(t.pos) ?? NaN))
    .slice(0, MAX_STOPS)
    .map((t) => ({ pos: num(t.pos, 0)!, align: (str(t.align) || "left") as TabAlign, leader: (str(t.leader) || "none") as TabLeader }));
}

const TabsDialog: DialogComponent = ({ editor, props, close }) => {
  const onResult = props?.onResult as ((v: unknown) => void) | undefined;
  const [basis, setBasis] = useState<TabStop[]>([]);
  const [defaultBasis, setDefaultBasis] = useState(36);
  const [stops, setStops] = useState<TabStop[]>([]);
  const [cleared, setCleared] = useState<number[]>([]);
  const [interval, setTabInterval] = useState<number | null>(36);
  const [pos, setPos] = useState<number | null>(null);
  const [align, setAlign] = useState<TabAlign>("left");
  const [leader, setLeader] = useState<TabLeader>("none");
  const [selected, setSelected] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const rp = props?.initial ? obj(props.initial) : obj(await query(editor, "para.state"));
      const settings = obj(await query(editor, "doc.settings").catch(() => ({})));
      const s = readStops(rp);
      const d = num(props?.defaultTab ?? settings.defaultTab, 36) ?? 36;
      if (!live) return;
      setBasis(s);
      setStops(s);
      setDefaultBasis(d);
      setTabInterval(d);
      if (s[0]) pick(s[0]);
      setLoaded(true);
    })().catch(() => setLoaded(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pick = (t: TabStop) => {
    setSelected(t.pos);
    setPos(t.pos);
    setAlign(t.align);
    setLeader(t.leader);
  };
  const sorted = useMemo(() => [...stops].sort((a, b) => a.pos - b.pos), [stops]);

  const setStop = () => {
    const at = pos ?? (sorted.length ? sorted[sorted.length - 1].pos + (interval ?? 36) : interval ?? 36);
    if (stops.length >= MAX_STOPS && !stops.some((t) => Math.abs(t.pos - at) < 1e-3)) return;
    const next = { pos: at, align, leader };
    setStops((s) => [...s.filter((t) => Math.abs(t.pos - at) >= 1e-3), next]);
    setCleared((c) => c.filter((p) => Math.abs(p - at) >= 1e-3));
    setSelected(at);
    setPos(at);
  };
  const clearStop = () => {
    const at = selected ?? pos;
    if (at === null) return;
    const hit = stops.find((t) => Math.abs(t.pos - at) < 1e-3);
    if (!hit) return;
    setStops((s) => s.filter((t) => t !== hit));
    if (basis.some((b) => Math.abs(b.pos - at) < 1e-3)) setCleared((c) => [...c, at]);
    const rest = sorted.filter((t) => t !== hit);
    if (rest[0]) pick(rest[0]);
    else (setSelected(null), setPos(null));
  };
  const clearAll = () => {
    setCleared(basis.map((b) => b.pos));
    setStops([]);
    setSelected(null);
    setPos(null);
  };

  const ok = async () => {
    // A position typed but not Set is set, as Word does on OK.
    let final = stops;
    if (pos !== null && !stops.some((t) => Math.abs(t.pos - pos) < 1e-3)) final = [...stops, { pos, align, leader }];
    if (onResult) return onResult({ tabs: final, default: interval ?? defaultBasis });
    const params = tabsParams(basis, defaultBasis, final, cleared, interval ?? defaultBasis);
    if (params) await editor.run("para.tabs", params);
    close();
  };

  return (
    <Sheet title="Tabs" width={520} onOk={ok} okDisabled={!loaded} close={close} name="tabs">
      <div className="kdx-columns" style={{ marginTop: 14 }}>
        <div className="kdx-stack">
          <Field label="Tab stop position">
            <MeasureInput value={pos} onChange={setPos} min={-1584} max={1584} label="Tab stop position" />
          </Field>
          <ListBox
            items={sorted.map((t) => ({ value: t.pos, label: formatLength(t.pos), detail: t.align === "left" ? undefined : t.align }))}
            value={selected}
            onChange={(p) => {
              const t = stops.find((x) => Math.abs(x.pos - p) < 1e-3);
              if (t) pick(t);
            }}
            height={150}
            label="Tab stops"
            empty="No tab stops"
          />
          <div className="kdx-inline">
            <Button onClick={setStop}>Set</Button>
            <Button onClick={clearStop} disabled={selected === null}>
              Clear
            </Button>
            <Button onClick={clearAll} disabled={stops.length === 0}>
              Clear All
            </Button>
          </div>
        </div>
        <div className="kdx-stack">
          <Field label="Default tab stops">
            <MeasureInput value={interval} onChange={setTabInterval} min={0} max={1584} label="Default tab stops" />
          </Field>
          <Section title="Alignment">
            <div className="kdx-pad">
              <Radios<TabAlign> value={align} onChange={setAlign} options={[["left", "Left"], ["center", "Center"], ["right", "Right"], ["decimal", "Decimal"], ["bar", "Bar"]]} />
            </div>
          </Section>
          <Section title="Leader">
            <div className="kdx-pad">
              <Radios<TabLeader>
                value={leader}
                onChange={setLeader}
                options={[
                  ["none", "1 None"],
                  ["dot", "2 ……."],
                  ["hyphen", "3 -------"],
                  ["underscore", "4 ______"],
                  ["middleDot", "5 ·······"],
                ]}
              />
            </div>
          </Section>
        </div>
      </div>
      {cleared.length > 0 && <p className="kdx-note">Tab stops to be cleared: {cleared.map((p) => formatLength(p)).join(", ")}</p>}
    </Sheet>
  );
};

registerDialog("tabs", TabsDialog);
