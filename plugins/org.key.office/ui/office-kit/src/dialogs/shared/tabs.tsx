// Tabs: the shared body of Word's and PowerPoint's Tabs dialog (Paragraph › Tabs…). The stops
// as a list (position, alignment, leader), Set / Clear / Clear All, and the default interval. A
// binding says how its editor reads the stops, which alignments and leaders it has, and what OK
// runs with the final list (or hands back to a parent dialog).
import { useEffect, useMemo, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { ListBox, MeasureInput, Radios } from "../fields";
import { Button, Field, Section, Sheet } from "../Sheet";
import { formatLength } from "../units";

export interface TabStop<A extends string = string, L extends string = string> {
  pos: number;
  align: A;
  leader: L;
}

/** What an editor's Tabs dialog has. */
export interface TabsOptions {
  /** Alignments: [value, label]; the first is a new stop's. */
  aligns: [string, string][];
  /** Leaders: [value, label] (the first is a new stop's), or null when stops have none. */
  leaders: [string, string][] | null;
  maxStops: number;
  /** What the list shows beside a stop's position. */
  detail?(stop: TabStop): string | undefined;
}

/** What a binding's OK sees. */
export interface TabsResult {
  editor: EditorController;
  props: Record<string, unknown>;
  close: () => void;
  /** The stops and interval as the dialog opened. */
  basis: TabStop[];
  defaultBasis: number;
  /** The stops now (a position typed but not Set is set, as Word does on OK). */
  stops: TabStop[];
  /** Positions of opening stops cleared. */
  cleared: number[];
  /** The default interval now. */
  interval: number;
}

/** How an editor drives the Tabs dialog. */
export interface TabsBinding {
  options: TabsOptions;
  load(editor: EditorController, props: Record<string, unknown>): Promise<{ stops: TabStop[]; defaultTab: number }>;
  ok(result: TabsResult): Promise<void> | void;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;

export function TabsDialog({ editor, props: given, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: TabsBinding }) {
  const props = given ?? {};
  const { options } = binding;
  const [basis, setBasis] = useState<TabStop[]>([]);
  const [defaultBasis, setDefaultBasis] = useState(36);
  const [stops, setStops] = useState<TabStop[]>([]);
  const [cleared, setCleared] = useState<number[]>([]);
  const [interval, setTabInterval] = useState<number | null>(36);
  const [pos, setPos] = useState<number | null>(null);
  const [align, setAlign] = useState<string>(options.aligns[0]?.[0] ?? "left");
  const [leader, setLeader] = useState<string>(options.leaders?.[0]?.[0] ?? "none");
  const [selected, setSelected] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const { stops: s0, defaultTab: d } = await binding.load(editor, props);
      const s = s0.slice(0, options.maxStops);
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
    if (stops.length >= options.maxStops && !stops.some((t) => near(t.pos, at))) return;
    const next = { pos: at, align, leader };
    setStops((s) => [...s.filter((t) => !near(t.pos, at)), next]);
    setCleared((c) => c.filter((p) => !near(p, at)));
    setSelected(at);
    setPos(at);
  };
  const clearStop = () => {
    const at = selected ?? pos;
    if (at === null) return;
    const hit = stops.find((t) => near(t.pos, at));
    if (!hit) return;
    setStops((s) => s.filter((t) => t !== hit));
    if (basis.some((b) => near(b.pos, at))) setCleared((c) => [...c, at]);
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
    if (pos !== null && !stops.some((t) => near(t.pos, pos))) final = [...stops, { pos, align, leader }];
    await binding.ok({ editor, props, close, basis, defaultBasis, stops: final, cleared, interval: interval ?? defaultBasis });
  };

  return (
    <Sheet title="Tabs" width={520} onOk={ok} okDisabled={!loaded} close={close} name="tabs">
      <div className="kdx-columns" style={{ marginTop: 14 }}>
        <div className="kdx-stack">
          <Field label="Tab stop position">
            <MeasureInput value={pos} onChange={setPos} min={-1584} max={1584} label="Tab stop position" />
          </Field>
          <ListBox
            items={sorted.map((t) => ({ value: t.pos, label: formatLength(t.pos), detail: options.detail ? options.detail(t) : t.align === options.aligns[0]?.[0] ? undefined : t.align }))}
            value={selected}
            onChange={(p) => {
              const t = stops.find((x) => near(x.pos, p));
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
              <Radios<string> value={align} onChange={setAlign} options={options.aligns} />
            </div>
          </Section>
          {options.leaders && (
            <Section title="Leader">
              <div className="kdx-pad">
                <Radios<string> value={leader} onChange={setLeader} options={options.leaders} />
              </div>
            </Section>
          )}
        </div>
      </div>
      {cleared.length > 0 && <p className="kdx-note">Tab stops to be cleared: {cleared.map((p) => formatLength(p)).join(", ")}</p>}
    </Sheet>
  );
}

/** The Tabs dialog on `binding`, as a registrable dialog. */
export function tabsDialog(binding: TabsBinding): DialogComponent {
  return ({ editor, props, close }) => <TabsDialog editor={editor} props={props} close={close} binding={binding} />;
}

/** Registers the Tabs dialog under `id` on an editor's registry. */
export function registerTabsDialog(registry: EditorRegistry, id: string, binding: TabsBinding): void {
  registry.registerDialog(id, tabsDialog(binding));
}
