// The selected tab's groups and how they fit the width: groups shrink as the window narrows the
// way Word's do (the least important first lose their labels, large → small → icon, then fold
// into one button that drops the group down). The compact strip's dropdowns and its "More"
// palette draw the same groups.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { useEditor, useEditorState, type EditorRegistry, type RibbonGroupDefinition } from "../state/editor";
import { ControlView } from "./controls";
import type { Control, GroupDef, TabDef } from "./model";
import { Popover } from "./popover";
import { tipProps } from "./tooltip";
import { formatShortcut, runCommand } from "./util";

// ── groups ───────────────────────────────────────────────────────────
export type Level = 0 | 1 | 2;

export function GroupFrame({ title, icon, level, launcher, children, keyId }: { title: string; icon: IconName; level: Level; launcher?: GroupDef["launcher"]; children: ReactNode; keyId: string }) {
  const editor = useEditor();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const launch = launcher ? (
    <button
      type="button"
      className="kr-launcher"
      aria-label={launcher.tip ?? `${title} settings`}
      data-kt={`${title} settings`}
      onMouseDown={(e) => e.preventDefault()}
      {...tipProps({ title: launcher.tip ?? `${title} Settings`, shortcut: formatShortcut(editor.info(launcher.cmd)?.shortcut) })}
      onClick={() => void runCommand(editor, launcher.cmd, launcher.params)}
    >
      <Icon name="launcher" size={10} />
    </button>
  ) : null;
  if (level === 2) {
    return (
      <section className="kr-group is-folded" aria-label={title} data-group={keyId}>
        <button ref={btn} type="button" className={`kr-btn is-large${open ? " is-open" : ""}`} data-kt={title} aria-haspopup="dialog" aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
          <span className="kr-btn-icon"><Icon name={icon} size={24} /></span>
          <span className="kr-btn-label"><span>{title}<Icon name="chevronDown" size={9} className="kr-caret" /></span></span>
        </button>
        {open && (
          <Popover anchor={btn.current} onClose={() => setOpen(false)} className="kr-group-popover" label={title}>
            <section className="kr-group" aria-label={title}>
              <div className="kr-group-body">{children}</div>
              <div className="kr-group-title"><span>{title}</span>{launch}</div>
            </section>
          </Popover>
        )}
      </section>
    );
  }
  return (
    <section className={`kr-group${level ? " is-compact" : ""}`} aria-label={title} data-group={keyId}>
      <div className="kr-group-body">{children}</div>
      <div className="kr-group-title"><span>{title}</span>{launch}</div>
    </section>
  );
}

export function BuiltInGroup({ g, level }: { g: GroupDef; level: Level }) {
  const editor = useEditor();
  const shown = useEditorState((s) => (g.when ? g.when(s, editor) : true));
  if (!shown) return null;
  return (
    <GroupFrame title={g.title} icon={g.icon} level={level} launcher={g.launcher} keyId={g.id}>
      {level === 1 ? compactLayout(g.controls) : g.controls.map((c, i) => <ControlView key={i} c={c} compact={false} />)}
    </GroupFrame>
  );
}

const isLarge = (c: Control) => "size" in c && c.size === "large" && (c.type === "button" || c.type === "menu" || c.type === "split" || c.type === "color");

/** Word's middle size: runs of two or more large buttons become stacks of up to three small
 * ones; a lone large button stays large; small rows lose their labels. */
function compactLayout(controls: Control[]): ReactNode[] {
  const out: ReactNode[] = [];
  let run: Control[] = [];
  const flush = () => {
    if (run.length === 1) out.push(<ControlView key={out.length} c={run[0]} compact={false} />);
    else
      for (let i = 0; i < run.length; i += 3)
        out.push(
          <span key={out.length} className="kr-stack">
            {run.slice(i, i + 3).map((c, j) => <ControlView key={j} c={c} compact />)}
          </span>,
        );
    run = [];
  };
  for (const c of controls) {
    if (isLarge(c)) run.push(c);
    else {
      flush();
      out.push(<ControlView key={out.length} c={c} compact />);
    }
  }
  flush();
  return out;
}

export function ContributedGroup({ g, level }: { g: RibbonGroupDefinition; level: Level }) {
  const editor = useEditor();
  const C = g.component;
  return (
    <GroupFrame title={g.title} icon="citation" level={level === 1 ? 0 : level} keyId={g.id}>
      <C editor={editor} compact={level === 1} />
    </GroupFrame>
  );
}

export type Slot = { kind: "built"; g: GroupDef } | { kind: "contributed"; g: RibbonGroupDefinition };

export function slotsFor(tab: TabDef, registry: EditorRegistry): Slot[] {
  const slots: Slot[] = tab.groups.map((g) => ({ kind: "built", g }));
  for (const c of registry.ribbonGroupsFor(tab.name)) {
    const at = c.after ? slots.findIndex((s) => s.kind === "built" && s.g.title === c.after) : -1;
    slots.splice(at >= 0 ? at + 1 : 0, 0, { kind: "contributed", g: c });
  }
  return slots;
}

/** The order groups shrink in: lowest priority first, right to left among equals. */
function shrinkOrder(slots: Slot[]): number[] {
  return slots
    .map((s, i) => ({ i, p: s.kind === "built" ? (s.g.priority ?? 0) : 3 }))
    .sort((a, b) => a.p - b.p || b.i - a.i)
    .map((x) => x.i);
}

/** The reductions in the order they are tried: each group shrinks (built-in groups, and
 *  contributed ones with a compact size), then folds. */
function reductions(order: number[], slots: Slot[]): [number, Level][] {
  const shrinks = (s: Slot) => s.kind === "built" || !!s.g.compact;
  return [...order.filter((i) => shrinks(slots[i])).map((i): [number, Level] => [i, 1]), ...order.map((i): [number, Level] => [i, 2])];
}

/**
 * Chooses each group's size from measured widths, the way Word does: reductions are applied in
 * order until the row fits, then undone again from the most important group down wherever the
 * row still fits without them. The groups are drawn once at each size to measure them (three
 * renders before paint), so fitting never takes a render per step.
 */
export function chooseLevels(widths: number[][], steps: [number, Level][], available: number): Level[] {
  const count = widths[0]?.length ?? 0;
  const levels: Level[] = Array.from({ length: count }, () => 0);
  const total = () => levels.reduce<number>((sum, l, i) => sum + (widths[l]?.[i] ?? 0), 0);
  const applied: number[] = [];
  for (let k = 0; k < steps.length && total() > available; k++) {
    const [i, lvl] = steps[k];
    if (levels[i] < lvl) {
      levels[i] = lvl;
      applied.push(k);
    }
  }
  for (let a = applied.length - 1; a >= 0; a--) {
    const [i, lvl] = steps[applied[a]];
    if (levels[i] !== lvl) continue;
    const back = (lvl === 2 && applied.slice(0, a).some((k) => steps[k][0] === i && steps[k][1] === 1) ? 1 : 0) as Level;
    const before = levels[i];
    levels[i] = back;
    if (total() > available) levels[i] = before;
  }
  return levels;
}

type FitPhase = 0 | 1 | 2 | "fit" | "check";
/** A width that changes again within this is being dragged; fit exactly once it rests. */
export const LIVE_SETTLE_MS = 150;

export function TabBody({ tab, version }: { tab: TabDef; version: number }) {
  const registry = useEditor().registry;
  const slots = useMemo(() => slotsFor(tab, registry), [tab, registry]);
  const order = useMemo(() => shrinkOrder(slots), [slots]);
  const steps = useMemo(() => reductions(order, slots), [order, slots]);
  const body = useRef<HTMLDivElement>(null);
  const widths = useRef<number[][]>([]);
  const [fit, setFit] = useState<{ phase: FitPhase; levels: Level[]; extra: number }>({ phase: 0, levels: slots.map(() => 0), extra: 0 });
  const width = useRef(0);
  const refit = () => setFit({ phase: 0, levels: slots.map(() => 0), extra: 0 });
  useLayoutEffect(() => {
    widths.current = [];
    refit();
  }, [tab, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    if (typeof fit.phase === "number") {
      // Measure every group at this size, then draw them all at the next one.
      const w = slots.map((s) => {
        const g = el.querySelector<HTMLElement>(`:scope > [data-group="${CSS.escape(s.g.id)}"]`);
        return g ? g.getBoundingClientRect().width : 0;
      });
      widths.current[fit.phase] = w;
      if (fit.phase === 0 && el.scrollWidth <= el.clientWidth + 1) {
        setFit({ phase: "check", levels: fit.levels, extra: 0 });
        return;
      }
      if (fit.phase < 2) {
        const next = (fit.phase + 1) as 1 | 2;
        setFit({ phase: next, levels: slots.map((s) => (next === 1 && s.kind === "contributed" ? 0 : next)), extra: 0 });
        return;
      }
      setFit({ phase: "fit", levels: chooseLevels(widths.current, steps, el.clientWidth - fit.extra), extra: fit.extra });
      return;
    }
    if (fit.phase === "fit") {
      // Rounding and separators can still leave it a pixel or two over: ask for a little more room.
      if (el.scrollWidth > el.clientWidth + 1 && fit.extra < 120) {
        const extra = fit.extra + (el.scrollWidth - el.clientWidth) + 2;
        setFit({ phase: "fit", levels: chooseLevels(widths.current, steps, el.clientWidth - extra), extra });
      } else setFit({ ...fit, phase: "check" });
    }
  });
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    let last = -Infinity;
    let settle = 0;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (Math.abs(w - width.current) > 1) {
        // The groups' widths at each size don't depend on the room: once measured, a new width
        // only chooses levels again. While the width keeps changing (a pane's edge or the window
        // dragged) that is all: no measuring, so no forced layout of the window each frame; the
        // exact fit (which reads layout) follows LIVE_SETTLE_MS after the last change.
        const known = widths.current.length === 3 && widths.current.every((row) => row?.length === slots.length);
        const now = performance.now();
        const live = now - last < LIVE_SETTLE_MS;
        last = now;
        clearTimeout(settle);
        if (live) {
          if (known) {
            const levels = chooseLevels(widths.current, steps, w);
            // Same levels as now: nothing to draw (most frames of a drag).
            setFit((f) => (f.phase === "check" && f.levels.length === levels.length && f.levels.every((l, i) => l === levels[i]) ? f : { phase: "check", levels, extra: 0 }));
          }
          settle = window.setTimeout(() => (known ? setFit({ phase: "fit", levels: chooseLevels(widths.current, steps, el.clientWidth), extra: 0 }) : refit()), LIVE_SETTLE_MS);
        } else if (known) setFit({ phase: "fit", levels: chooseLevels(widths.current, steps, w), extra: 0 });
        else refit();
      }
      width.current = w;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(settle);
    };
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps
  // A group that grows once drawn (a control shown when its command's state arrives, a longer
  // label) makes the measured widths stale: measure again if the fitted groups no longer fit.
  const phase = useRef(fit.phase);
  phase.current = fit.phase;
  const remeasured = useRef(0);
  useEffect(() => {
    remeasured.current = 0;
  }, [tab, version]);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (phase.current !== "check" || el.scrollWidth <= el.clientWidth + 1 || remeasured.current >= 3) return;
      remeasured.current++;
      widths.current = [];
      refit();
    });
    for (const g of el.children) ro.observe(g);
    return () => ro.disconnect();
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps
  const levels = fit.levels.length === slots.length ? fit.levels : slots.map(() => 0 as Level);
  return (
    <div ref={body} className={`kr-ribbon-groups${fit.phase === "check" ? "" : " is-fitting"}`} role="toolbar" aria-label={tab.label ?? tab.name}>
      {slots.map((s, i) =>
        s.kind === "built" ? <BuiltInGroup key={s.g.id} g={s.g} level={levels[i]} /> : <ContributedGroup key={`c-${s.g.id}`} g={s.g} level={levels[i]} />,
      )}
    </div>
  );
}

