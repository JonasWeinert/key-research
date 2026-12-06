// The ribbon, in two modes the user switches between (the toggle at the strip's end, ⌘F1, a
// double-click on a tab, the ribbon's context menu):
// - compact: one slim row, the Quick Access Toolbar, a section selector and the section's most
//   used controls (`Compact.tsx`), command search and the strip's buttons;
// - full: the tab strip (File, the tabs, the contextual tabs the selection brings up) over the
//   selected tab's groups, which fold to the width (`groups.tsx`).
// Both share the row: only its middle changes, and the groups open below it. The switch glides
// (the groups' height, the middle's cross-fade), can be reversed halfway, and keeps the tab: a
// section is a tab (or one of a tab's own sections), so the selection's contextual tabs bring up
// their sections too. The mode is remembered per editor kind.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon, iconFor, type IconName } from "../icons";
import { registerUiCommand, useEditor, useEditorState, type EditorController, type EditorRegistry } from "../state/editor";
import { CommandSearch, type CommandSearchHandle } from "./CommandSearch";
import { compactSections, sectionForTab, type CompactSection } from "./sections";
import { CompactStrip, TOGGLE_SHORTCUT } from "./Compact";
import { applyLayout, parseLayout, type RibbonLayout } from "./customized";
import { TabBody } from "./groups";
import { useKeytips } from "./keytips";
import { MenuPopover } from "./Menu";
import { commandIds, item, sep, type MenuItem, type RibbonMode, type RibbonSpec, type TabDef } from "./model";
import { TooltipLayer, hideTip, tipProps } from "./tooltip";
import { formatShortcut, isMac, labelOf, remember, remembered, runCommand } from "./util";

// ── the ribbon's own ui.* commands ───────────────────────────────────
interface RibbonApi {
  selectTab(name: string): void;
  /** `value` true: compact (the old "collapse the ribbon"), false: full; none toggles. */
  toggleCollapsed(value?: boolean): void;
  setMode(mode?: RibbonMode): void;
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
registerUiCommand("ui.ribbonMode", (editor, p) => {
  const m = (p as { mode?: string } | undefined)?.mode;
  apis.get(editor)?.setMode(m === "compact" || m === "full" ? m : undefined);
});
registerUiCommand("ui.keytips", (editor) => apis.get(editor)?.showKeytips());
registerUiCommand("ui.focusRibbon", (editor) => apis.get(editor)?.showKeytips());
registerUiCommand("ui.commandSearch", (editor) => apis.get(editor)?.focusSearch());
registerUiCommand("tools.search", (editor) => apis.get(editor)?.focusSearch());
registerUiCommand("ui.quickAccessToolbar", (editor, p) => apis.get(editor)?.setQat((p as { value?: boolean } | undefined)?.value));

// ── the editor's ribbon ──────────────────────────────────────────────
const NO_SPEC: RibbonSpec = {
  allTabs: [],
  activeContexts: () => new Set(),
  visibleTabs: () => ({ tabs: [], contextual: [] }),
  autoSelect: () => null,
  qat: { defaults: [], choices: [] },
};
/** The spec an editor's registry (or one of its parents) carries. */
export function ribbonSpec(registry: EditorRegistry | undefined): RibbonSpec {
  return registry ? (registry.ribbon ?? ribbonSpec(registry.parent)) : NO_SPEC;
}

/** The remembered mode; a ribbon collapsed before the compact strip existed opens compact. */
export function initialMode(spec: RibbonSpec): RibbonMode {
  const m = remembered<unknown>("ribbonMode", null, spec.storage);
  if (m === "compact" || m === "full") return m;
  return remembered("ribbonCollapsed", false, spec.storage) ? "compact" : (spec.defaultMode ?? "compact");
}

/** How long the switch takes (ribbon.css: --kr-mode-ms); the part left behind is dropped after. */
const SWITCH_MS = 260;


// ── Quick Access Toolbar ─────────────────────────────────────────────

interface QatState {
  ids: string[];
  shown: boolean;
}
function useQat(editor: EditorController, spec: RibbonSpec) {
  const [qat, setQatState] = useState<QatState>(() => remembered("qat", { ids: spec.qat.defaults, shown: true }, spec.storage));
  const set = useCallback((next: QatState) => {
    setQatState(next);
    remember("qat", next, spec.storage);
  }, [spec]);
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

function QuickAccess({ qat, choices, onToggle, onHide }: { qat: string[]; choices: [string, string][]; onToggle(id: string, on: boolean): void; onHide(): void }) {
  const editor = useEditor();
  useEditorState((s) => qat.map((id) => `${s.commands[id]?.enabled ?? true}${s.commands[id]?.checked ?? ""}`).join() + s.dirty);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const menu: MenuItem[] = [
    { kind: "heading", label: "Customize Quick Access Toolbar" },
    ...choices.map(([id, label]): MenuItem => ({ cmd: id, label, checked: () => qat.includes(id), action: () => onToggle(id, !qat.includes(id)) })),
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


// ── the ribbon ───────────────────────────────────────────────────────
export function Ribbon() {
  const editor = useEditor();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<CommandSearchHandle>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const bodyId = useId();
  const spec = ribbonSpec(editor.registry);
  const home = spec.defaultTab ?? "Home";
  const [tabName, setTabName] = useState<string>(() => remembered("tab", home, spec.storage));
  const { qat, set: setQat, add: qatAdd, remove: qatRemove } = useQat(editor, spec);
  const qatRef = useRef(qat);
  qatRef.current = qat;
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; cmd?: string } | null>(null);

  // ── mode: `mode` is the choice, `visual` what the styles show, `mounted` what is drawn (both
  // parts while switching: the switch starts from the current look, so it can turn back halfway).
  const [mode, setModeState] = useState<RibbonMode>(() => initialMode(spec));
  const [visual, setVisual] = useState<RibbonMode>(mode);
  const [mounted, setMounted] = useState({ compact: mode === "compact", full: mode === "full" });
  const setMode = useCallback((next?: RibbonMode) => {
    setModeState((m) => {
      const n = next ?? (m === "compact" ? "full" : "compact");
      remember("ribbonMode", n, spec.storage);
      return n;
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (mode === visual) return;
    if (!mounted.compact || !mounted.full) {
      setMounted({ compact: true, full: true });
      return;
    }
    // The part coming in is drawn in its leaving look first; read the layout so it transitions.
    void root.current?.offsetHeight;
    setVisual(mode);
  }, [mode, mounted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mounted.compact === (visual === "compact") && mounted.full === (visual === "full")) return;
    const el = root.current;
    const done = () => {
      // Focus in the part that goes stays in the ribbon: on the toggle, which doesn't move.
      const leaving = el?.querySelector(visual === "full" ? ".kr-compact" : ".kr-ribbon-body-wrap");
      if (leaving?.contains(document.activeElement)) toggleRef.current?.focus({ preventScroll: true });
      setMounted({ compact: visual === "compact", full: visual === "full" });
    };
    // Once the groups' height has arrived (or soon after, when nothing moves: reduced motion).
    const onEnd = (e: TransitionEvent) => {
      if (e.propertyName === "grid-template-rows" && (e.target as Element).classList.contains("kr-ribbon-body-wrap")) done();
    };
    el?.addEventListener("transitionend", onEnd);
    const t = window.setTimeout(done, SWITCH_MS * 4);
    return () => {
      el?.removeEventListener("transitionend", onEnd);
      window.clearTimeout(t);
    };
  }, [visual, mounted]);

  const contextKey = useEditorState((s) => [...spec.activeContexts(s)].sort().join(","));
  const specKey = useEditorState((s) => spec.tabsKey?.(s) ?? "");
  const { tabs: builtIn, contextual } = useMemo(() => spec.visibleTabs(editor.state), [contextKey, specKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // The user's ribbon (Customize Ribbon), read again when its dialogs close.
  const [layout, setLayout] = useState<RibbonLayout | null>(null);
  const customizing = useEditorState((s) => s.dialogs.some((d) => d.id === "customizeRibbon" || d.id === "customizeQuickAccess"));
  const layoutRead = useRef(false);
  useEffect(() => {
    if (customizing || spec.engineLayout === false) return;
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
    const leading = spec.leading ?? [];
    const first = contextual.filter((t) => leading.includes(t.name));
    return [...first, ...tabs, ...contextual.filter((t) => !leading.includes(t.name))];
  }, [tabs, contextual]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = all.find((t) => t.name === tabName) ?? all.find((t) => t.name === home)!;

  // A contextual tab appearing is selected (Picture Format for a new picture); leaving it goes back.
  const prevCtx = useRef<Set<string>>(new Set(contextKey ? contextKey.split(",") : []));
  const prevTab = useRef<string>(home);
  useEffect(() => {
    const next = new Set(contextKey ? contextKey.split(",") : []);
    const pick = spec.autoSelect(prevCtx.current, next);
    prevCtx.current = next;
    if (pick && all.some((t) => t.name === pick)) {
      if (!all.find((t) => t.name === tabName)?.contextual) prevTab.current = tabName;
      setTabName(pick);
    } else if (!all.some((t) => t.name === tabName)) setTabName(prevTab.current);
  }, [contextKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectTab = useCallback((name: string) => {
    setTabName(name);
    if (!all.find((t) => t.name === name)?.contextual) remember("tab", name, spec.storage);
  }, [all]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── compact sections: one per tab, or a tab's own (the last used of them shows for the tab).
  const sections = useMemo(() => compactSections(all), [all]);
  const [lastSection, setLastSection] = useState<Record<string, string>>(() => remembered("compactSection", {}, spec.storage));
  const section = sectionForTab(sections, current.name, lastSection) ?? sections[0];
  const pickSection = useCallback((s: CompactSection) => {
    selectTab(s.tab.name);
    if (s.tab.sections?.length)
      setLastSection((l) => {
        const next = { ...l, [s.tab.name]: s.key };
        remember("compactSection", next, spec.storage);
        return next;
      });
  }, [selectTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sectionMenu, setSectionMenu] = useState(false);

  // The editor may draw the shown tab again (Word: References once it knows of Word citations).
  const version = spec.useTabVersion?.(editor, current) ?? 0;

  // States for the shown tab's commands.
  useEffect(() => {
    void editor.refreshStates(commandIds(current)).catch(() => {});
  }, [current, editor]);

  const toggleCollapsed = useCallback((value?: boolean) => setMode(value === undefined ? undefined : value ? "compact" : "full"), [setMode]);

  // Keytips: in compact mode the first level is the section menu's rows (and the QAT's).
  const keytipMenu = useRef(false);
  const keytips = useKeytips(root, true, {
    extraRoots: () => [...document.querySelectorAll<HTMLElement>(".kr-section-menu")],
    onLevel: (level) => {
      if (level === "tabs" && visual === "compact") {
        keytipMenu.current = true;
        setSectionMenu(true);
      } else if (keytipMenu.current) {
        keytipMenu.current = false;
        if (level === "off") setSectionMenu(false);
      }
    },
    ready: (level) => level !== "tabs" || visual !== "compact" || !!document.querySelector(".kr-section-menu"),
  });
  useEffect(() => {
    apis.set(editor, {
      selectTab,
      toggleCollapsed,
      setMode,
      showKeytips: keytips.show,
      focusSearch: () => search.current?.focus(),
      setQat: (show) => setQat({ ...qat, shown: show ?? !qat.shown }),
    });
  });
  // ⌘F1 switches between the compact strip and the full ribbon; ⌃⌥Q (Alt+Q) goes to the command search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F1" && (isMac ? e.metaKey : e.ctrlKey)) {
        e.preventDefault();
        setMode();
      } else if (e.code === "KeyQ" && e.altKey && (isMac ? e.ctrlKey : !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [setMode]);

  // ── tab strip fitting: tighter tabs, then "»". The strip's end is as narrow as the compact row
  // wants it in both modes (search as a button, the strip buttons as icons), so it never moves
  // as the modes switch and leaves the room to the tabs or the section's controls.
  const strip = useRef<HTMLDivElement>(null);
  const tabsBox = useRef<HTMLDivElement>(null);
  const [stripFit, setStripFit] = useState({ level: 2, hidden: 0 });
  const tabsKey = all.map((t) => t.name).join("|");
  // Tabs to move into the overflow menu, in order: plain tabs from the right, then contextual ones; never the current tab.
  const overflowOrder = useMemo(() => {
    const plain = all.filter((t) => !t.contextual).reverse();
    const ctx = all.filter((t) => t.contextual).reverse();
    return [...plain, ...ctx];
  }, [all]);
  const hiddenTabs = useMemo(() => overflowOrder.filter((t) => t !== current).slice(0, stripFit.hidden), [overflowOrder, current, stripFit.hidden]);
  useLayoutEffect(() => setStripFit({ level: 2, hidden: 0 }), [tabsKey, current.name]);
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
        settle = window.setTimeout(() => setStripFit({ level: 2, hidden: 0 }), 150);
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

  const full = visual === "full";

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
        { cmd: "ui.ribbonMode", label: "Compact Toolbar", icon: "ribbonCollapse", checked: () => mode === "compact", action: () => setMode("compact") },
        { cmd: "ui.ribbonMode", label: "Full Ribbon", icon: "ribbonExpand", checked: () => mode === "full", action: () => setMode("full"), shortcut: "Mod+F1" },
        ...(qat.shown ? [] : [{ cmd: "ui.quickAccessToolbar", label: "Show Quick Access Toolbar", action: () => setQat({ ...qat, shown: true }) } as MenuItem]),
      ]
    : [];

  const toggleLabel = mode === "full" ? "Show Compact Toolbar" : "Show Full Ribbon";
  return (
    <div
      ref={root}
      className={`kr-ribbon is-${visual}${mounted.compact && mounted.full ? " is-switching" : ""}${keytips.active ? " has-keytips" : ""}`}
      data-ribbon-mode={mode}
      role="region"
      aria-label="Ribbon"
      onContextMenu={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest("input, select")) return;
        e.preventDefault();
        setCtxMenu({ x: e.clientX, y: e.clientY, cmd: t.closest<HTMLElement>("[data-cmd]")?.dataset.cmd });
      }}
    >
      <div ref={strip} className={`kr-ribbon-strip is-tight-end${stripFit.level >= 3 ? " is-tight-tabs" : ""}`}>
        {qat.shown && (
          <QuickAccess
            qat={qat.ids}
            choices={spec.qat.choices}
            onToggle={(id, on) => (on ? qatAdd(id) : qatRemove(id))}
            onHide={() => setQat({ ...qat, shown: false })}
          />
        )}
        <div className="kr-strip-mid">
          {/* The tabs stay (hidden in compact mode): they fit the strip, so its end looks the same in both modes. */}
          <div ref={tabsBox} className="kr-tabs" role="tablist" aria-label="Ribbon tabs" inert={!full} aria-hidden={!full || undefined}>
            {/* A host that manages files (Key: `host.file`) has no File tab. */}
            {!editor.host.file && spec.fileTab !== false && (
              <button
                type="button"
                role="tab"
                className="kr-tab kr-tab-file"
                data-tab-keytip={full ? "F" : undefined}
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
                  aria-selected={t === current}
                  aria-controls={bodyId}
                  className={`kr-tab${t === current ? " is-current" : ""}${t.contextual ? " is-contextual" : ""}${firstOfContext ? " is-context-start" : ""}`}
                  data-tab-keytip={full ? t.keytip : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectTab(t.name)}
                  onDoubleClick={() => setMode("compact")}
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
                data-tab-keytip={full ? "ZZ" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setMoreOpen(true)}
              >
                <Icon name="more" size={14} />
              </button>
            )}
          </div>
          {mounted.compact && section && (
            <CompactStrip
              sections={sections}
              current={section}
              version={version}
              menuOpen={sectionMenu}
              setMenuOpen={setSectionMenu}
              onPick={pickSection}
              onExpand={() => setMode("full")}
              inert={full}
              keytipScope={!full}
            />
          )}
        </div>
        {moreOpen && (
          <MenuPopover
            anchor={moreRef.current}
            onClose={() => setMoreOpen(false)}
            label="More tabs"
            spec={all
              .filter((t) => hiddenTabs.includes(t))
              .map((t): MenuItem => ({ cmd: "ui.tab", label: t.label ?? t.name, action: () => selectTab(t.name) }))}
          />
        )}
        <div className="kr-strip-end">
          <CommandSearch ref={search} iconOnly />
          {spec.StripEnd && <spec.StripEnd editor={editor} />}
          <button
            ref={toggleRef}
            type="button"
            className="kr-mode-toggle"
            aria-expanded={mode === "full"}
            aria-controls={bodyId}
            aria-label={toggleLabel}
            data-tab-keytip="ZR"
            data-mode-toggle
            onMouseDown={(e) => e.preventDefault()}
            {...tipProps({ title: toggleLabel, body: mode === "full" ? "One slim row with each section’s most used commands." : "Every command, in tabs and groups.", shortcut: TOGGLE_SHORTCUT })}
            onClick={() => {
              hideTip();
              setMode();
            }}
          >
            <Icon name="chevronDown" size={12} className="kr-mode-chevron" />
          </button>
        </div>
      </div>
      {mounted.full && (
        <div className="kr-ribbon-body-wrap" inert={!full} aria-hidden={!full || undefined}>
          <div className="kr-ribbon-body-clip">
            <div id={bodyId} className="kr-ribbon-body" role="tabpanel" aria-label={current.label ?? current.name} data-keytip-scope={full || undefined}>
              <TabBody key={current.name} tab={current} version={version} />
            </div>
          </div>
        </div>
      )}
      {ctxMenu && <MenuPopover anchor={{ x: ctxMenu.x, y: ctxMenu.y }} spec={ctxSpec} onClose={() => setCtxMenu(null)} label="Ribbon" />}
      {keytips.layer}
      <TooltipLayer />
    </div>
  );
}
