// Settings › Layout (beside Appearance): the shell's composition. Presets as tiles with a
// miniature of each, then every option on its own, grouped by what it moves. Each change goes
// to the kernel at once and every window redraws, so the window behind the sheet is the live
// preview. "Reset to preset" drops the options changed on top of the chosen preset.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Group, Row } from "../Settings";
import { Icon, isIconName } from "../icons";
import { Button } from "@key/design-system";
import { CLASSIC_LAYOUT, columns, KEY_LAYOUT, type ActiveLayout, type LayoutChoice, type LayoutPresetEntry, type ShellLayout } from "../../shared/shell-layout";
import type { ThemeList } from "../../shared/themes";
import { activityItems, activityLook, arrangeActivity, currentActivityId, moveActivity } from "../contributions/activity";
import { pluginsRevision, subscribePlugins } from "../contributions/lifecycle";
import { useContributionPoint } from "../contributions/registry";
import type { ThemeApi } from "./AppearanceSettings";
import { BarEditor } from "./CustomiseBars";
import "./layout-settings.css";

/** Key's presets while the kernel has not answered (crates/key-plugin-api key-layouts.json). */
const FALLBACK: LayoutPresetEntry[] = [{ id: "classic", name: "Classic", description: "Sidebar on the left, tabs along the top, inspector on the right.", layout: CLASSIC_LAYOUT }];

/** A miniature window drawn from a layout: its columns in order, the title band, tabs, the
 *  content (on a card when inset) and the inspector. Colours are the window's own tokens. */
export function LayoutMini({ layout }: { layout: ShellLayout }) {
  const card = layout.inset !== "none" || layout.tabStyle === "floating";
  const side = (where: "left" | "right") => (
    <>
      {layout.inspector === where && <span className="kx-layout-mini-inspector" />}
      {layout.panels === where && <span className="kx-layout-mini-panel" />}
    </>
  );
  return (
    <span className="kx-layout-mini" data-card={card || undefined} data-title={layout.titleBar} aria-hidden>
      {columns(layout).map((c) =>
        c === "activity" ? (
          <span key={c} className="kx-layout-mini-activity"><i /><i /><i /></span>
        ) : c === "sidebar" ? (
          <span key={c} className="kx-layout-mini-sidebar"><i /><i /><i /><i /></span>
        ) : c === "tabs" ? (
          <span key={c} className="kx-layout-mini-vtabs" data-narrow={layout.narrowTabs || undefined}><i /><i /><i /></span>
        ) : (
          <span key={c} className="kx-layout-mini-main">
            <span className="kx-layout-mini-band" data-style={layout.tabStyle}>
              {layout.tabs === "top" ? <><b /><i /><i /></> : <em />}
            </span>
            <span className="kx-layout-mini-work">
              {side("left")}
              <span className="kx-layout-mini-center">
                <span className="kx-layout-mini-content" />
                {layout.panels === "bottom" && <span className="kx-layout-mini-bottom" />}
              </span>
              {side("right")}
            </span>
            {layout.statusBar && <span className="kx-layout-mini-status" />}
          </span>
        ),
      )}
    </span>
  );
}

function Tile({ title, detail, layout, selected, onChoose }: { title: string; detail: string; layout: ShellLayout; selected: boolean; onChoose(): void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="kx-appearance-tile kx-layout-tile" title={detail} onClick={onChoose}>
      <span className="kx-appearance-preview kx-layout-preview">
        <LayoutMini layout={layout} />
      </span>
      <span className="kx-appearance-name">{title}</span>
      <small>{detail}</small>
    </button>
  );
}

/** A segmented control of an option's values. */
function Choice<V extends string>({ label, value, options, onChange, disabled }: { label: string; value: V; options: [V, string][]; onChange(v: V): void; disabled?: boolean }) {
  return (
    <div className="kx-segmented kx-layout-segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} aria-pressed={value === v} disabled={disabled} onClick={() => onChange(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}

const SIDES: ["left" | "right", string][] = [["left", "Left"], ["right", "Right"]];
const STEPS: ["none" | "small" | "medium" | "large", string][] = [["none", "None"], ["small", "Small"], ["medium", "Medium"], ["large", "Large"]];

/** Which options differ from the preset, by label, for the reset line. */
const OPTION_NAMES: Record<keyof ShellLayout, string> = {
  sidebar: "sidebar", tabs: "tabs", narrowTabs: "tab list width", activityBar: "activity bar", tabStyle: "tab style", inspector: "inspector",
  panels: "panels", statusBar: "status bar", titleBar: "title bar", inset: "inset", rounding: "rounding",
};

function ActivityItems({ active, choose }: { active: ActiveLayout; choose(choice: LayoutChoice): void }) {
  useContributionPoint(activityItems);
  useSyncExternalStore(subscribePlugins, pluginsRevision);
  const arranged = arrangeActivity(activityItems.all(), active.activity);
  const ids = arranged.map((a) => a.id);
  const hidden = new Set((active.activity.hidden ?? []).map(currentActivityId));
  return (
    <ul className="kx-layout-activity" aria-label="Activity bar items">
      {arranged.map(({ entry, id }, index) => { const { title, icon } = activityLook(entry); return (
        <li key={id}>
          <input
            type="checkbox"
            className="kx-switch"
            aria-label={`Show ${title}`}
            checked={!hidden.has(id)}
            onChange={(e) => {
              const next = new Set(hidden);
              if (e.target.checked) next.delete(id);
              else next.add(id);
              choose({ activity: { ...active.activity, hidden: [...next] } });
            }}
          />
          <Icon name={isIconName(icon) ? icon : "puzzle"} size={16} />
          <span>{title}</span>
          <span className="kx-layout-activity-moves">
            <button type="button" aria-label={`Move ${title} up`} title="Move up" disabled={index === 0} onClick={() => choose({ activity: { ...active.activity, order: moveActivity(ids, id, -1) } })}>
              <Icon name="chevronUp" size={12} />
            </button>
            <button type="button" aria-label={`Move ${title} down`} title="Move down" disabled={index === ids.length - 1} onClick={() => choose({ activity: { ...active.activity, order: moveActivity(ids, id, 1) } })}>
              <Icon name="chevronDown" size={12} />
            </button>
          </span>
        </li>
      ); })}
    </ul>
  );
}

export default function LayoutSettings({ api = (window as unknown as { key?: { theme?: ThemeApi } }).key?.theme }: { api?: ThemeApi }) {
  const [list, setList] = useState<ThemeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (!api) return;
    void api.list().then(setList, (e: Error) => setError(e.message));
  }, [api]);
  useEffect(() => {
    refresh();
    return api?.onChange?.(() => refresh());
  }, [api, refresh]);
  const active = list?.layout ?? KEY_LAYOUT;
  const presets = list?.layouts?.length ? list.layouts : FALLBACK;
  const L = active.layout;
  const choose = (choice: LayoutChoice) => {
    if (!api) return;
    setError(null);
    // Shown at once; every window follows the kernel's answer.
    setList((l) => (l && choice.set ? { ...l, layout: { ...active, layout: { ...active.layout, ...choice.set }, modified: true } } : l));
    void api.choose({ layout: choice }).then(refresh, (e: Error) => {
      setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      refresh();
    });
  };
  const set = (patch: Partial<ShellLayout>) => choose({ set: patch });
  const suggested = presets.find((p) => p.id === active.suggested);
  const changed = (Object.keys(active.overrides ?? {}) as (keyof ShellLayout)[]).map((k) => OPTION_NAMES[k]);
  return (
    <>
      <Group title="Layout" footer="Every window changes as you choose. Themes can add layouts of their own; a mode can suggest one, which Automatic follows.">
        <div className="kx-settings-row kx-settings-row-wide">
          <div className="kx-appearance-themes kx-layout-presets" role="radiogroup" aria-label="Layout">
            <Tile title="Automatic" detail={suggested ? `Follows the mode: ${suggested.name}` : "Follows the mode: Classic"} layout={(suggested ?? presets[0]).layout} selected={active.automatic} onChoose={() => choose({ preset: null })} />
            {presets.map((p) => (
              <Tile key={p.id} title={p.name} detail={p.description} layout={p.layout} selected={!active.automatic && active.preset === p.id} onChoose={() => choose({ preset: p.id })} />
            ))}
          </div>
        </div>
        {active.modified && (
          <Row label={`Changed from ${active.name}`} detail={changed.length ? changed.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Some options"}>
            <Button onClick={() => choose({ reset: true })}>Reset to preset</Button>
          </Row>
        )}
        {(error || active.problem) && (
          <div className="kx-settings-row kx-appearance-notice" role="alert">
            <Icon name="warning" size={14} />
            <span>{error ?? active.problem}</span>
          </div>
        )}
        {list?.unavailable && (
          <div className="kx-settings-row kx-appearance-notice">
            <Icon name="warning" size={14} />
            <span>Key’s kernel is not running, so the layout can’t be changed right now.</span>
          </div>
        )}
      </Group>
      <Group title="Sidebar and tabs">
        <Row label="Sidebar" detail="Hidden leaves more room; the sidebar button brings it back.">
          <Choice label="Sidebar" value={L.sidebar} options={[["left", "Left"], ["right", "Right"], ["hidden", "Hidden"]]} onChange={(sidebar) => set({ sidebar })} />
        </Row>
        <Row label="Tabs" detail="Along the top of each group, or listed down the side with their groups.">
          <Choice label="Tabs" value={L.tabs} options={[["top", "Top"], ["side", "Side"]]} onChange={(tabs) => set({ tabs })} />
        </Row>
        <Row label="Narrow tab list" detail="Icons only, with each tab’s title on hover.">
          <input type="checkbox" className="kx-switch" aria-label="Narrow tab list" checked={L.narrowTabs} disabled={L.tabs !== "side"} onChange={(e) => set({ narrowTabs: e.target.checked })} />
        </Row>
        <Row label="Tab style" detail="Floating puts each tab and the content on rounded cards.">
          <Choice label="Tab style" value={L.tabStyle} options={[["attached", "Attached"], ["floating", "Floating"], ["compact", "Compact"]]} onChange={(tabStyle) => set({ tabStyle })} />
        </Row>
      </Group>
      <Group title="Panels and bars">
        <Row label="Activity bar" detail="A column of icons for Library, Search, Inbox and the rest.">
          <Choice label="Activity bar" value={L.activityBar} options={[["left", "Left"], ["right", "Right"], ["off", "Off"]]} onChange={(activityBar) => set({ activityBar })} />
        </Row>
        <Row label="Inspector">
          <Choice label="Inspector" value={L.inspector} options={SIDES} onChange={(inspector) => set({ inspector })} />
        </Row>
        <Row label="Agent and other panels">
          <Choice label="Agent and other panels" value={L.panels} options={[["left", "Left"], ["right", "Right"], ["bottom", "Bottom"]]} onChange={(panels) => set({ panels })} />
        </Row>
        <Row label="Status bar">
          <input type="checkbox" className="kx-switch" aria-label="Status bar" checked={L.statusBar} onChange={(e) => set({ statusBar: e.target.checked })} />
        </Row>
      </Group>
      <Group title="Window" footer="Inset and rounding are steps of Key’s spacing and corner scales, so every layout keeps the same proportions.">
        <Row label="Title bar">
          <Choice label="Title bar" value={L.titleBar} options={[["regular", "Regular"], ["compact", "Compact"]]} onChange={(titleBar) => set({ titleBar })} />
        </Row>
        <Row label="Content inset" detail="Room around the content, which then sits on a card.">
          <Choice label="Content inset" value={L.inset} options={STEPS} onChange={(inset) => set({ inset })} />
        </Row>
        <Row label="Corner rounding" detail={L.inset === "none" && L.tabStyle !== "floating" ? "Needs an inset or floating tabs." : undefined}>
          <Choice label="Corner rounding" value={L.rounding} options={STEPS} disabled={L.inset === "none" && L.tabStyle !== "floating"} onChange={(rounding) => set({ rounding })} />
        </Row>
      </Group>
      {/* S12: the bars' layout for every workspace; a workspace's own is in Customise Sidebar… and
          Customise Bottom Bar… (the bars' menus and the View menu). */}
      {(["sidebar", "bottomBar"] as const).map((bar) => (
        <Group key={bar} title={bar === "sidebar" ? "Sidebar" : "Bottom bar"} footer="For every workspace. A workspace can have its own: right-click the bar, then Customise.">
          <div className="kx-settings-row kx-settings-row-wide">
            <BarEditor bar={bar} layout={active} choose={(choice) => (api ? api.choose({ layout: choice }).then(refresh) : Promise.reject(Error("Key’s kernel is not running")))} />
          </div>
        </Group>
      ))}
      {L.activityBar !== "off" && (
        <Group title="Activity bar items" footer="Option-↑ and Option-↓ move the focused item in the bar itself.">
          <div className="kx-settings-row kx-settings-row-wide">
            <ActivityItems active={active} choose={choose} />
          </div>
        </Group>
      )}
    </>
  );
}

