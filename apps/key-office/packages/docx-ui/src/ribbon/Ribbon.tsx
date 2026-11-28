// The ribbon: Quick Access Toolbar, the tab strip (File, the tabs, the contextual tabs the
// selection brings up), command search, Comments / Editing / Share, and the selected tab's groups.
// Groups shrink as the window narrows the way Word's do: the least important first lose their
// labels (large → small → icon), then fold into one button that drops the group down. The ribbon
// can be collapsed to its tab strip (double-click a tab, ⌘F1) and shown on demand.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { registerUiCommand, ribbonGroupsFor, useEditor, useEditorState, type EditorController, type RibbonGroupDefinition } from "../state/editor";
import { CommandSearch, type CommandSearchHandle } from "./CommandSearch";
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
 * Fits the groups to the width the way Word does: reductions are applied in order until the row
 * fits; then, from the most important group down, each reduction is undone again if the row
 * still fits without it, so folding one wide group gives the others their room back.
 */
function TabBody({ tab, version }: { tab: TabDef; version: number }) {
  const slots = useMemo(() => slotsFor(tab), [tab]);
  const order = useMemo(() => shrinkOrder(slots), [slots]);
  const steps = useMemo(() => reductions(order, slots), [order, slots]);
  const body = useRef<HTMLDivElement>(null);
  const fresh = (): Fit => ({ levels: slots.map(() => 0 as Level), next: 0, phase: "shrink", undo: [], trying: null });
  const [fit, setFit] = useState<Fit>(fresh);
  const width = useRef(0);
  useLayoutEffect(() => setFit(fresh()), [tab, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const over = el.scrollWidth > el.clientWidth + 1;
    if (fit.phase === "shrink") {
      if (over && fit.next < steps.length) {
        const [i, lvl] = steps[fit.next];
        const levels = [...fit.levels];
        if (levels[i] < lvl) levels[i] = lvl;
        setFit({ ...fit, levels, next: fit.next + 1, undo: [...fit.undo, fit.next] });
      } else setFit({ ...fit, phase: "grow", trying: null });
      return;
    }
    if (fit.phase !== "grow") return;
    if (fit.trying !== null) {
      if (over) {
        // Didn't fit: put the reduction back and stop trying it.
        const [i, lvl] = steps[fit.trying];
        const levels = [...fit.levels];
        levels[i] = lvl;
        setFit({ ...fit, levels, trying: null, undo: fit.undo.filter((k) => k !== fit.trying) });
        return;
      }
      setFit({ ...fit, trying: null, undo: fit.undo.filter((k) => k !== fit.trying) });
      return;
    }
    // Undo the latest remaining reduction (the most important group first) and see whether it fits.
    const k = fit.undo[fit.undo.length - 1];
    if (k === undefined) {
      setFit({ ...fit, phase: "done" });
      return;
    }
    const [i, lvl] = steps[k];
    if (lvl === 1 && fit.levels[i] === 2) {
      // Still folded: its shrink step has nothing to give back.
      setFit({ ...fit, undo: fit.undo.slice(0, -1) });
      return;
    }
    const levels = [...fit.levels];
    levels[i] = (lvl === 2 && steps.slice(0, k).some(([j, l]) => j === i && l === 1) ? 1 : 0) as Level;
    setFit({ ...fit, levels, trying: k });
  });
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (Math.abs(w - width.current) > 1) setFit(fresh());
      width.current = w;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps
  const levels = fit.levels.length === slots.length ? fit.levels : slots.map(() => 0 as Level);
  return (
    <div ref={body} className={`kr-ribbon-groups${fit.phase === "done" ? "" : " is-fitting"}`} role="toolbar" aria-label={tab.label ?? tab.name}>
      {slots.map((s, i) =>
        s.kind === "built" ? <BuiltInGroup key={s.g.id} g={s.g} level={levels[i]} /> : <ContributedGroup key={`c-${s.g.id}`} g={s.g} level={levels[i]} />,
      )}
    </div>
  );
}
interface Fit {
  levels: Level[];
  /** Next reduction to apply while shrinking. */
  next: number;
  phase: "shrink" | "grow" | "done";
  /** Applied reductions not yet tried for undoing, in the order applied. */
  undo: number[];
  /** The reduction being tried without (grow phase). */
  trying: number | null;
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
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; cmd?: string } | null>(null);

  const contextKey = useEditorState((s) => [...activeContexts(s)].sort().join(","));
  const devKey = useEditorState((s) => s.commands["developer.designMode"] !== undefined);
  const { tabs, contextual } = useMemo(() => visibleTabs(editor.state), [contextKey, devKey]); // eslint-disable-line react-hooks/exhaustive-deps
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

  // The current tab stays in view when the strip scrolls (narrow windows, contextual tabs).
  useEffect(() => {
    root.current?.querySelector<HTMLElement>(".kr-tab.is-current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, all]);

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
      <div className="kr-ribbon-strip">
        {qat.shown && (
          <QuickAccess
            qat={qat.ids}
            onToggle={(id, on) => (on ? qatAdd(id) : qatRemove(id))}
            onHide={() => setQat({ ...qat, shown: false })}
          />
        )}
        <div className="kr-tabs" role="tablist" aria-label="Ribbon tabs">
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
          {all.map((t, i) => {
            const firstOfContext = t.contextual && all[i - 1]?.contextual !== t.contextual;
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
        </div>
        <div className="kr-strip-end">
          <CommandSearch ref={search} />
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
