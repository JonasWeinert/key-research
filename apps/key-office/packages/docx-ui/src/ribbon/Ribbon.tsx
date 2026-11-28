// The ribbon: Quick Access Toolbar, the tab strip (File, the tabs, the contextual tabs the
// selection brings up), command search, Comments / Editing / Share, and the selected tab's groups.
// Groups shrink as the window narrows the way Word's do: the least important first lose their
// labels (large → small → icon), then fold into one button that drops the group down. The ribbon
// can be collapsed to its tab strip (double-click a tab, ⌘F1) and shown on demand.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { registerUiCommand, ribbonGroupsFor, useEditor, useEditorState, type EditorController, type RibbonGroupDefinition } from "../state/editor";
import { CommandSearch, type CommandSearchHandle } from "./CommandSearch";
import { applyLayout, parseLayout, type RibbonLayout } from "./customized";
import { ControlView } from "./controls";
import { useKeytips } from "./keytips";
import { MenuPopover } from "./Menu";
import { commandIds, item, sep, type Control, type GroupDef, type MenuItem, type TabDef } from "./model";
import { Popover } from "./popover";
import { activeContexts, autoSelect, visibleTabs } from "./tabs";
import { detectWordCitations, wordCitations } from "./tabs/review";
import { TooltipLayer, hideTip, tipProps } from "./tooltip";
import { formatShortcut, isMac, labelOf, remember, remembered, runCommand } from "./util";

// ── the ribbon's own ui.* commands ───────────────────────────────────
interface RibbonApi {
  selectTab(name: string): void;
  toggleCollapsed(value?: boolean): void;
  showKeytips(): void;
  focusSearch(): void;
  setQat(show?: boolean): void;
}
const apis = new WeakMap<EditorController, RibbonApi>();
registerUiCommand("ui.tab", (editor, p) => {
  const tab = (p as { tab?: string } | undefined)?.tab;
  if (tab) apis.get(editor)?.selectTab(tab);
});
registerUiCommand("ui.collapseRibbon", (editor, p) => apis.get(editor)?.toggleCollapsed((p as { value?: boolean } | undefined)?.value));
registerUiCommand("ui.keytips", (editor) => apis.get(editor)?.showKeytips());
registerUiCommand("ui.focusRibbon", (editor) => apis.get(editor)?.showKeytips());
registerUiCommand("ui.commandSearch", (editor) => apis.get(editor)?.focusSearch());
registerUiCommand("tools.search", (editor) => apis.get(editor)?.focusSearch());
registerUiCommand("ui.quickAccessToolbar", (editor, p) => apis.get(editor)?.setQat((p as { value?: boolean } | undefined)?.value));

// ── Quick Access Toolbar ─────────────────────────────────────────────
export const DEFAULT_QAT = ["file.save", "edit.undo", "edit.redo"];
const QAT_CHOICES: [string, string][] = [
  ["file.autosave", "AutoSave"], ["file.new", "New"], ["file.open", "Open"], ["file.save", "Save"], ["file.print", "Print"], ["edit.undo", "Undo"],
  ["edit.redo", "Redo"], ["edit.repeat", "Repeat"], ["review.spelling", "Spelling & Grammar"], ["review.readAloud", "Read Aloud"],
  ["table.draw", "Draw Table"], ["view.readMode", "Read Mode"], ["file.exportPdf", "Export PDF"],
];

interface QatState {
  ids: string[];
  shown: boolean;
}
function useQat(editor: EditorController) {
  const [qat, setQatState] = useState<QatState>(() => remembered("qat", { ids: DEFAULT_QAT, shown: true }));
  const set = useCallback((next: QatState) => {
    setQatState(next);
    remember("qat", next);
  }, []);
  const add = (id: string) => {
    if (qat.ids.includes(id)) return;
    set({ ...qat, ids: [...qat.ids, id] });
    void editor.run("tools.customizeRibbon", { qatAdd: id }).catch(() => {});
  };
  const removeId = (id: string) => {
    set({ ...qat, ids: qat.ids.filter((x) => x !== id) });
    void editor.run("tools.customizeRibbon", { qatRemove: id }).catch(() => {});
  };
  return { qat, set, add, remove: removeId };
}

function QuickAccess({ qat, onToggle, onHide }: { qat: string[]; onToggle(id: string, on: boolean): void; onHide(): void }) {
  const editor = useEditor();
  useEditorState((s) => qat.map((id) => `${s.commands[id]?.enabled ?? true}${s.commands[id]?.checked ?? ""}`).join() + s.dirty);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const menu: MenuItem[] = [
    { kind: "heading", label: "Customize Quick Access Toolbar" },
    ...QAT_CHOICES.map(([id, label]): MenuItem => ({ cmd: id, label, checked: () => qat.includes(id), action: () => onToggle(id, !qat.includes(id)) })),
    sep,
    item("ui.dialog", "More Commands…", { name: "customizeQuickAccess" }),
    { cmd: "ui.quickAccessToolbar", label: "Hide Quick Access Toolbar", action: onHide },
  ];
  return (
    <div className="kr-qat" role="toolbar" aria-label="Quick Access Toolbar">
      {qat.map((id, i) => {
        const st = editor.command(id);
        const label = labelOf(editor, id);
        const icon: IconName = iconFor(id) ?? "more";
        return (
          <button
            key={id}
            type="button"
            className={`kr-qat-btn${st.checked ? " is-on" : ""}`}
            disabled={!st.enabled}
            aria-label={label}
            data-qat-keytip={String(i + 1)}
            data-cmd={id}
            onMouseDown={(e) => e.preventDefault()}
            {...tipProps({ title: label, shortcut: formatShortcut(editor.info(id)?.shortcut), disabled: st.enabled ? undefined : st.reason })}
            onClick={() => {
              hideTip();
              void runCommand(editor, id);
            }}
          >
            <Icon name={icon} size={16} />
          </button>
        );
      })}
      <button ref={ref} type="button" className="kr-qat-btn kr-qat-more" aria-label="Customize Quick Access Toolbar" aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
        <Icon name="chevronDown" size={10} />
      </button>
      {open && <MenuPopover anchor={ref.current} spec={menu} onClose={() => setOpen(false)} label="Quick Access Toolbar" />}
    </div>
  );
}

// ── groups ───────────────────────────────────────────────────────────
type Level = 0 | 1 | 2;

function GroupFrame({ title, icon, level, launcher, children, keyId }: { title: string; icon: IconName; level: Level; launcher?: GroupDef["launcher"]; children: ReactNode; keyId: string }) {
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

function BuiltInGroup({ g, level }: { g: GroupDef; level: Level }) {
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

function ContributedGroup({ g, level }: { g: RibbonGroupDefinition; level: Level }) {
  const editor = useEditor();
  const C = g.component;
  return (
    <GroupFrame title={g.title} icon="citation" level={level === 1 ? 0 : level} keyId={g.id}>
      <C editor={editor} compact={level === 1} />
    </GroupFrame>
  );
}

type Slot = { kind: "built"; g: GroupDef } | { kind: "contributed"; g: RibbonGroupDefinition };

function slotsFor(tab: TabDef): Slot[] {
  const slots: Slot[] = tab.groups.map((g) => ({ kind: "built", g }));
  for (const c of ribbonGroupsFor(tab.name)) {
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
const LIVE_SETTLE_MS = 150;

function TabBody({ tab, version }: { tab: TabDef; version: number }) {
  const slots = useMemo(() => slotsFor(tab), [tab]);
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

// ── the ribbon ───────────────────────────────────────────────────────
export function Ribbon() {
  const editor = useEditor();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<CommandSearchHandle>(null);
  const [tabName, setTabName] = useState<string>(() => remembered("tab", "Home"));
  const [collapsed, setCollapsed] = useState<boolean>(() => remembered("ribbonCollapsed", false));
  const [peek, setPeek] = useState(false);
  const { qat, set: setQat, add: qatAdd, remove: qatRemove } = useQat(editor);
  const qatRef = useRef(qat);
  qatRef.current = qat;
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; cmd?: string } | null>(null);

  const contextKey = useEditorState((s) => [...activeContexts(s)].sort().join(","));
  const devKey = useEditorState((s) => s.commands["developer.designMode"] !== undefined);
  const { tabs: builtIn, contextual } = useMemo(() => visibleTabs(editor.state), [contextKey, devKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The user's ribbon (Customize Ribbon), read again when its dialogs close.
  const [layout, setLayout] = useState<RibbonLayout | null>(null);
  const customizing = useEditorState((s) => s.dialogs.some((d) => d.id === "customizeRibbon" || d.id === "customizeQuickAccess"));
  const layoutRead = useRef(false);
  useEffect(() => {
    if (customizing) return;
    let live = true;
    void editor.client
      .run("query", { doc: editor.state.doc, name: "ribbonLayout" })
      .then((v) => {
        const l = parseLayout(v);
        if (!live || !l) return;
        setLayout(l);
        // The engine's Quick Access Toolbar once it was customized there (always after the dialog).
        if (layoutRead.current || !l.qatDefault) setQat({ ...qatRef.current, ids: l.qat });
        layoutRead.current = true;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [customizing, editor]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabs = useMemo(() => applyLayout(builtIn, layout), [builtIn, layout]);
  const all = useMemo(() => {
    const outline = contextual.filter((t) => t.name === "Outlining");
    return [...outline, ...tabs, ...contextual.filter((t) => t.name !== "Outlining")];
  }, [tabs, contextual]);
  const current = all.find((t) => t.name === tabName) ?? all.find((t) => t.name === "Home")!;

  // A contextual tab appearing is selected (Picture Format for a new picture); leaving it goes back.
  const prevCtx = useRef<Set<string>>(new Set(contextKey ? contextKey.split(",") : []));
  const prevTab = useRef<string>("Home");
  useEffect(() => {
    const next = new Set(contextKey ? contextKey.split(",") : []);
    const pick = autoSelect(prevCtx.current, next);
    prevCtx.current = next;
    if (pick && all.some((t) => t.name === pick)) {
      if (!all.find((t) => t.name === tabName)?.contextual) prevTab.current = tabName;
      setTabName(pick);
    } else if (!all.some((t) => t.name === tabName)) setTabName(prevTab.current);
  }, [contextKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = useCallback((name: string) => {
    setTabName(name);
    if (!all.find((t) => t.name === name)?.contextual) remember("tab", name);
  }, [all]);

  // References shows Word's own citation group only in documents that use Word citations.
  const [, bump] = useState(0);
  useEffect(() => {
    if (current.name !== "References") return;
    let timer: number | undefined;
    let live = true;
    const check = () =>
      void detectWordCitations(editor).then((v) => {
        if (live && v !== wordCitations.get(editor)) {
          wordCitations.set(editor, v);
          bump((n) => n + 1);
        }
      });
    check();
    const off = editor.onPatch((p) => {
      if (p.rev === undefined) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 800);
    });
    return () => {
      live = false;
      off();
      window.clearTimeout(timer);
    };
  }, [current, editor]);

  // States for the shown tab's commands.
  useEffect(() => {
    void editor.refreshStates(commandIds(current)).catch(() => {});
  }, [current, editor]);

  const toggleCollapsed = useCallback((value?: boolean) => {
    setCollapsed((c) => {
      const next = value ?? !c;
      remember("ribbonCollapsed", next);
      return next;
    });
    setPeek(false);
  }, []);

  const keytips = useKeytips(root, true);
  useEffect(() => {
    apis.set(editor, {
      selectTab,
      toggleCollapsed,
      showKeytips: keytips.show,
      focusSearch: () => search.current?.focus(),
      setQat: (show) => setQat({ ...qat, shown: show ?? !qat.shown }),
    });
  });
  // ⌘F1 collapses or pins the ribbon; ⌃⌥Q (Alt+Q) goes to the command search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F1" && (isMac ? e.metaKey : e.ctrlKey)) {
        e.preventDefault();
        toggleCollapsed();
      } else if (e.code === "KeyQ" && e.altKey && (isMac ? e.ctrlKey : !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleCollapsed]);

  // A collapsed ribbon shown on demand hides again after a command or a click outside.
  useEffect(() => {
    if (!peek) return;
    const off = (e: PointerEvent) => {
      const t = e.target as Node;
      if (root.current?.contains(t) || (t instanceof Element && t.closest(".kr-popover"))) return;
      setPeek(false);
    };
    const unsub = editor.onPatch(() => setPeek(false));
    document.addEventListener("pointerdown", off, true);
    return () => {
      document.removeEventListener("pointerdown", off, true);
      unsub();
    };
  }, [peek, editor]);

  // ── tab strip fitting: search → icon, strip buttons → icons, tighter tabs, then "»" ──
  const strip = useRef<HTMLDivElement>(null);
  const tabsBox = useRef<HTMLDivElement>(null);
  const [stripFit, setStripFit] = useState({ level: 0, hidden: 0 });
  const tabsKey = all.map((t) => t.name).join("|");
  // Tabs to move into the overflow menu, in order: plain tabs from the right, then contextual ones; never the current tab.
  const overflowOrder = useMemo(() => {
    const plain = all.filter((t) => !t.contextual).reverse();
    const ctx = all.filter((t) => t.contextual).reverse();
    return [...plain, ...ctx];
  }, [all]);
  const hiddenTabs = useMemo(() => overflowOrder.filter((t) => t !== current).slice(0, stripFit.hidden), [overflowOrder, current, stripFit.hidden]);
  useLayoutEffect(() => setStripFit({ level: 0, hidden: 0 }), [tabsKey, current.name]);
  useLayoutEffect(() => {
    const el = tabsBox.current;
    if (!el) return;
    const over = el.scrollWidth - el.clientWidth;
    if (over <= 1) return;
    if (stripFit.level < 3) {
      setStripFit({ ...stripFit, level: stripFit.level + 1 });
      return;
    }
    // Hide enough tabs at once to make room (and room for the "»" button).
    const widthOf = (t: TabDef) => [...el.querySelectorAll<HTMLElement>("[role=tab]")].find((b) => b.textContent === (t.label ?? t.name))?.getBoundingClientRect().width ?? 0;
    const candidates = overflowOrder.filter((t) => t !== current);
    let need = over + (stripFit.hidden ? 0 : 30);
    let hidden = stripFit.hidden;
    while (need > 0 && hidden < candidates.length) need -= widthOf(candidates[hidden++]);
    if (hidden !== stripFit.hidden) setStripFit({ ...stripFit, hidden });
  });
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    let w = el.clientWidth;
    let settle = 0;
    // Fitted again once the width rests (fitting measures the tabs: a forced layout a frame
    // while a pane's edge or the window is dragged).
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - w) > 1) {
        clearTimeout(settle);
        settle = window.setTimeout(() => setStripFit({ level: 0, hidden: 0 }), LIVE_SETTLE_MS);
      }
      w = el.clientWidth;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(settle);
    };
  }, []);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const track = useEditorState((s) => !!s.commands["review.trackChanges"]?.checked);
  const commentsOn = useEditorState((s) => s.panes.includes("comments") || !!s.commands["view.commentsPane"]?.checked);
  const bodyShown = !collapsed || peek;
  const editingRef = useRef<HTMLButtonElement>(null);
  const [editingOpen, setEditingOpen] = useState(false);

  const ctxSpec: MenuItem[] = ctxMenu
    ? [
        ...(ctxMenu.cmd
          ? [qat.ids.includes(ctxMenu.cmd)
              ? { cmd: ctxMenu.cmd, label: "Remove from Quick Access Toolbar", action: () => qatRemove(ctxMenu.cmd!) }
              : { cmd: ctxMenu.cmd, label: "Add to Quick Access Toolbar", action: () => qatAdd(ctxMenu.cmd!) }, sep]
          : []),
        item("ui.dialog", "Customize Quick Access Toolbar…", { name: "customizeQuickAccess" }),
        item("ui.dialog", "Customize the Ribbon…", { name: "customizeRibbon" }),
        sep,
        { cmd: "ui.collapseRibbon", label: collapsed ? "Pin the Ribbon" : "Collapse the Ribbon", action: () => toggleCollapsed() },
        ...(qat.shown ? [] : [{ cmd: "ui.quickAccessToolbar", label: "Show Quick Access Toolbar", action: () => setQat({ ...qat, shown: true }) } as MenuItem]),
      ]
    : [];

  return (
    <div
      ref={root}
      className={`kr-ribbon${collapsed ? " is-collapsed" : ""}${peek ? " is-peek" : ""}${keytips.active ? " has-keytips" : ""}`}
      onContextMenu={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest("input")) return;
        e.preventDefault();
        setCtxMenu({ x: e.clientX, y: e.clientY, cmd: t.closest<HTMLElement>("[data-cmd]")?.dataset.cmd });
      }}
    >
      <div ref={strip} className={`kr-ribbon-strip${stripFit.level >= 2 ? " is-tight-end" : ""}${stripFit.level >= 3 ? " is-tight-tabs" : ""}`}>
        {qat.shown && (
          <QuickAccess
            qat={qat.ids}
            onToggle={(id, on) => (on ? qatAdd(id) : qatRemove(id))}
            onHide={() => setQat({ ...qat, shown: false })}
          />
        )}
        <div ref={tabsBox} className="kr-tabs" role="tablist" aria-label="Ribbon tabs">
          {/* A host that manages files (Key: `host.file`) has no File tab. */}
          {!editor.host.file && (
            <button
              type="button"
              role="tab"
              className="kr-tab kr-tab-file"
              data-tab-keytip="F"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void runCommand(editor, "ui.backstage", { open: true })}
            >
              File
            </button>
          )}
          {all.filter((t) => !hiddenTabs.includes(t)).map((t, i, shown) => {
            const firstOfContext = t.contextual && shown[i - 1]?.contextual !== t.contextual;
            return (
              <button
                key={t.name}
                type="button"
                role="tab"
                aria-selected={t === current && bodyShown}
                className={`kr-tab${t === current ? " is-current" : ""}${t.contextual ? " is-contextual" : ""}${firstOfContext ? " is-context-start" : ""}`}
                data-tab-keytip={t.keytip}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (collapsed) setPeek(!(peek && t === current));
                  selectTab(t.name);
                }}
                onDoubleClick={() => toggleCollapsed()}
              >
                {t.label ?? t.name}
              </button>
            );
          })}
          {hiddenTabs.length > 0 && (
            <button
              ref={moreRef}
              type="button"
              className={`kr-tab kr-tab-more${moreOpen ? " is-open" : ""}`}
              aria-label={`More tabs: ${hiddenTabs.map((t) => t.label ?? t.name).join(", ")}`}
              aria-haspopup="menu"
              data-tab-keytip="ZZ"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setMoreOpen(true)}
            >
              »
            </button>
          )}
        </div>
        {moreOpen && (
          <MenuPopover
            anchor={moreRef.current}
            onClose={() => setMoreOpen(false)}
            label="More tabs"
            spec={all
              .filter((t) => hiddenTabs.includes(t))
              .map((t): MenuItem => ({
                cmd: "ui.tab",
                label: t.label ?? t.name,
                action: () => {
                  if (collapsed) setPeek(true);
                  selectTab(t.name);
                },
              }))}
          />
        )}
        <div className="kr-strip-end">
          <CommandSearch ref={search} iconOnly={stripFit.level >= 1} />
          <button
            type="button"
            className={`kr-strip-btn${commentsOn ? " is-on" : ""}`}
            aria-pressed={commentsOn}
            onMouseDown={(e) => e.preventDefault()}
            {...tipProps({ title: "Comments", body: "Show the comments in this document." })}
            onClick={() => void runCommand(editor, "view.commentsPane", {})}
          >
            <Icon name="comment" size={16} />
            <span>Comments</span>
          </button>
          <button
            ref={editingRef}
            type="button"
            className={`kr-strip-btn${track ? " is-reviewing" : ""}`}
            aria-haspopup="menu"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setEditingOpen(true)}
          >
            <Icon name={track ? "reviewing" : "editing"} size={16} />
            <span>{track ? "Reviewing" : "Editing"}</span>
            <Icon name="chevronDown" size={9} />
          </button>
          {editingOpen && (
            <MenuPopover
              anchor={editingRef.current}
              onClose={() => setEditingOpen(false)}
              spec={[
                item("review.trackChanges", "Editing", { value: false }, { icon: "editing", tip: "Edit the document directly", checked: () => !track }),
                item("review.trackChanges", "Reviewing", { value: true }, { icon: "reviewing", tip: "Edits become suggestions", checked: () => track }),
              ]}
            />
          )}
          <button
            type="button"
            className="kr-strip-btn is-primary"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void runCommand(editor, "ui.backstage", { open: true, page: "export" })}
          >
            <Icon name="share" size={15} />
            <span>Share</span>
          </button>
        </div>
      </div>
      {bodyShown && (
        <div className="kr-ribbon-body">
          <TabBody key={current.name} tab={current} version={wordCitations.get(editor) ? 1 : 0} />
          <button
            type="button"
            className="kr-ribbon-pin"
            aria-label={collapsed ? "Pin the ribbon" : "Collapse the ribbon"}
            onMouseDown={(e) => e.preventDefault()}
            {...tipProps({ title: collapsed ? "Pin the Ribbon" : "Collapse the Ribbon", shortcut: isMac ? "⌘F1" : "Ctrl+F1" })}
            onClick={() => toggleCollapsed()}
          >
            <Icon name={collapsed ? "pin" : "chevronUp"} size={12} />
          </button>
        </div>
      )}
      {ctxMenu && <MenuPopover anchor={{ x: ctxMenu.x, y: ctxMenu.y }} spec={ctxSpec} onClose={() => setCtxMenu(null)} label="Ribbon" />}
      {keytips.layer}
      <TooltipLayer />
    </div>
  );
}
