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
    <div className="kd-qat" role="toolbar" aria-label="Quick Access Toolbar">
      {qat.map((id, i) => {
        const st = editor.command(id);
        const label = labelOf(editor, id);
        const icon: IconName = iconFor(id) ?? "more";
        return (
          <button
            key={id}
            type="button"
            className={`kd-qat-btn${st.checked ? " is-on" : ""}`}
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
      <button ref={ref} type="button" className="kd-qat-btn kd-qat-more" aria-label="Customize Quick Access Toolbar" aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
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
      className="kd-launcher"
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
      <section className="kd-group is-folded" aria-label={title} data-group={keyId}>
        <button ref={btn} type="button" className={`kd-btn is-large${open ? " is-open" : ""}`} data-kt={title} aria-haspopup="dialog" aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
          <span className="kd-btn-icon"><Icon name={icon} size={24} /></span>
          <span className="kd-btn-label"><span>{title}<Icon name="chevronDown" size={9} className="kd-caret" /></span></span>
        </button>
        {open && (
          <Popover anchor={btn.current} onClose={() => setOpen(false)} className="kd-group-popover" label={title}>
            <section className="kd-group" aria-label={title}>
              <div className="kd-group-body">{children}</div>
              <div className="kd-group-title"><span>{title}</span>{launch}</div>
            </section>
          </Popover>
        )}
      </section>
    );
  }
  return (
    <section className={`kd-group${level ? " is-compact" : ""}`} aria-label={title} data-group={keyId}>
      <div className="kd-group-body">{children}</div>
      <div className="kd-group-title"><span>{title}</span>{launch}</div>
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
          <span key={out.length} className="kd-stack">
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
      <C editor={editor} />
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

function levelsAt(order: number[], steps: number, count: number): Level[] {
  const levels: Level[] = Array.from({ length: count }, () => 0);
  for (let k = 0; k < steps; k++) {
    const i = order[k % order.length];
    levels[i] = (k < order.length ? 1 : 2) as Level;
  }
  return levels;
}

function TabBody({ tab, onOverflow }: { tab: TabDef; onOverflow?: () => void }) {
  const slots = useMemo(() => slotsFor(tab), [tab]);
  const order = useMemo(() => shrinkOrder(slots), [slots]);
  const body = useRef<HTMLDivElement>(null);
  const [steps, setSteps] = useState(0);
  const max = order.length * 2;
  const width = useRef(0);
  useLayoutEffect(() => setSteps(0), [tab]);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    if (el.scrollWidth > el.clientWidth + 1 && steps < max) setSteps(steps + 1);
    else if (steps >= max) onOverflow?.();
  });
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > width.current + 1) setSteps(0);
      else if (el.scrollWidth > w + 1) setSteps((s) => Math.min(max, s + 1));
      width.current = w;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [max]);
  const levels = levelsAt(order, steps, slots.length);
  return (
    <div ref={body} className="kd-ribbon-groups" role="toolbar" aria-label={tab.label ?? tab.name}>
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
    root.current?.querySelector<HTMLElement>(".kd-tab.is-current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, all]);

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
      if (root.current?.contains(t) || (t instanceof Element && t.closest(".kd-popover"))) return;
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
      className={`kd-ribbon${collapsed ? " is-collapsed" : ""}${peek ? " is-peek" : ""}${keytips.active ? " has-keytips" : ""}`}
      onContextMenu={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest("input")) return;
        e.preventDefault();
        setCtxMenu({ x: e.clientX, y: e.clientY, cmd: t.closest<HTMLElement>("[data-cmd]")?.dataset.cmd });
      }}
    >
      <div className="kd-ribbon-strip">
        {qat.shown && (
          <QuickAccess
            qat={qat.ids}
            onToggle={(id, on) => (on ? qatAdd(id) : qatRemove(id))}
            onHide={() => setQat({ ...qat, shown: false })}
          />
        )}
        <div className="kd-tabs" role="tablist" aria-label="Ribbon tabs">
          <button
            type="button"
            role="tab"
            className="kd-tab kd-tab-file"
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
                className={`kd-tab${t === current ? " is-current" : ""}${t.contextual ? " is-contextual" : ""}${firstOfContext ? " is-context-start" : ""}`}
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
        <div className="kd-strip-end">
          <CommandSearch ref={search} />
          <button
            type="button"
            className={`kd-strip-btn${commentsOn ? " is-on" : ""}`}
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
            className={`kd-strip-btn${track ? " is-reviewing" : ""}`}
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
            className="kd-strip-btn is-primary"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void runCommand(editor, "ui.backstage", { open: true, page: "export" })}
          >
            <Icon name="share" size={15} />
            <span>Share</span>
          </button>
        </div>
      </div>
      {bodyShown && (
        <div className="kd-ribbon-body">
          <TabBody key={current.name} tab={current} />
          <button
            type="button"
            className="kd-ribbon-pin"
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
