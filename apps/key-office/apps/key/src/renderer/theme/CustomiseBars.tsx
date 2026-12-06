// S12: Customise Sidebar… and Customise Bottom Bar…: one sheet with the bar's layout (every
// section or item and every pin, hidden ones too, in order: drag or ⌥↑/⌥↓ to move, a checkbox to
// show) and, below, what can be pinned (every quick action, by plugin, and every command), with
// search. Changes go to the kernel at once (`themes.choose` › layout), app-wide or for this
// workspace only. Opened from the bars' right-click menus, the View menu, the palette and
// Settings › Appearance › Layout.
import { useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from "react";
import { GlobalDrawer } from "../GlobalDrawer";
import { SheetHeader } from "../sheet";
import { Icon, isIconName, type IconName } from "../icons";
import { commandRegistry } from "../commands/registry";
import { pluginsRevision, subscribePlugins } from "../contributions/lifecycle";
import { pluginManifests } from "../contributions/plugin-manifests";
import { quickActions, pinCandidates, resolvePin, type ResolvedPin } from "../contributions/quick-actions";
import { useContributionPoint } from "../contributions/registry";
import { sidebar, sidebarEntryId } from "../contributions/sidebar";
import { statusItems } from "../contributions/status";
import { announce } from "../a11y";
import { arrangeBar, barsFor, BAR_TITLE, dropInBar, hasOwnBars, keepAbsent, moveInBar, withPin, type BarChoice, type BarName } from "../../shared/bars";
import type { ActiveLayout, LayoutChoice } from "../../shared/shell-layout";
import "./layout-settings.css";

const pluginName = (id: string) => pluginManifests.find((m) => m.id === id)?.name ?? id;
/** The bottom bar's items say what they are only while they show; the sheet names them. */
const STATUS_TITLES: Readonly<Record<string, string>> = {
  "org.key.zotero/zotero": "Zotero sync",
  "org.key.agent/agent": "Agent",
  "org.key.search/work": "Background work",
  "org.key.feeds/inbox": "New in Inbox",
  "org.key.bibtex/autoexport": "BibTeX auto-export",
  "org.key.pdf/find-pdfs": "Finding PDFs",
  "org.key.library/md-export": "Markdown export",
  "org.key.fill/fill": "Filling fields",
};

interface Row { id: string; title: string; icon: IconName; detail: string; hidden: boolean; available: boolean; pin?: string }

/** The bar's rows as the sheet lists them: contributions of running plugins and the pins. */
export function barRows(bar: BarName, choice: BarChoice): Row[] {
  const entries =
    bar === "sidebar"
      ? sidebar.all().map((e) => ({ id: sidebarEntryId(e), value: { title: e.data.title, icon: e.data.icon, plugin: e.owner } }))
      : statusItems.all().map((e) => {
          const id = `${e.owner}/${e.data.id}`;
          return { id, value: { title: STATUS_TITLES[id] ?? pluginName(e.owner), icon: "info", plugin: e.owner } };
        });
  return arrangeBar(entries, choice).flatMap((a): Row[] => {
    if (a.kind === "entry") return [{ id: a.id, title: a.value.title, icon: isIconName(a.value.icon) ? a.value.icon : "puzzle", detail: pluginName(a.value.plugin), hidden: a.hidden, available: true }];
    const pin = resolvePin(a.target);
    return [{ id: a.id, title: pin?.title ?? a.target, icon: pin?.icon ?? "pin", detail: pin ? "Pinned" : "Pinned · not available now", hidden: a.hidden, available: !!pin, pin: a.target }];
  });
}

interface EditorProps {
  bar: BarName;
  layout: ActiveLayout;
  workspaceId?: string;
  workspaceName?: string;
  choose(choice: LayoutChoice): Promise<unknown>;
}

/** The sheet, for the bars' menus, the View menu and the palette. */
export function CustomiseBars({ onClose, ...props }: EditorProps & { onClose(): void }) {
  const title = BAR_TITLE[props.bar];
  return (
    <GlobalDrawer presentation="sheet" label={`Customise ${title}`} onClose={onClose}>
      <div className="key-property-editor kx-customise-bars" role="dialog" aria-label={`Customise ${title}`} data-modal-view={props.bar}>
        <SheetHeader title={`Customise ${title}`} subtitle="Drag or press ⌥↑ and ⌥↓ to move; untick to hide." onClose={onClose} />
        <div className="key-property-body">
          <BarEditor {...props} />
        </div>
      </div>
    </GlobalDrawer>
  );
}

/** The editor itself; Settings › Appearance › Layout shows it inline (Settings is a sheet too). */
export function BarEditor({ bar, layout, workspaceId, workspaceName, choose }: EditorProps) {
  useContributionPoint(sidebar);
  useContributionPoint(statusItems);
  useContributionPoint(quickActions);
  useSyncExternalStore(subscribePlugins, pluginsRevision);
  useSyncExternalStore(commandRegistry.subscribe, commandRegistry.snapshot);
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<string>();
  const own = hasOwnBars(layout, workspaceId);
  const [scope, setScope] = useState<"app" | "workspace">(own ? "workspace" : "app");
  const choice = scope === "workspace" ? barsFor(layout, workspaceId)[bar] : ((bar === "sidebar" ? layout.sidebar : layout.bottomBar) ?? {});
  const rows = barRows(bar, choice);
  const ids = rows.map((r) => r.id);
  const title = BAR_TITLE[bar];

  const save = (next: BarChoice) => {
    setError(undefined);
    void choose({ [bar]: next, ...(scope === "workspace" && workspaceId ? { workspace: workspaceId } : {}) }).catch((e) => setError(String(e)));
  };
  const order = (present: string[]) => save({ ...choice, order: keepAbsent(present, choice.order) });
  const move = (id: string, step: number) => {
    const next = moveInBar(ids, id, step);
    order(next);
    const row = rows.find((r) => r.id === id);
    announce(`${row?.title ?? "Item"} moved to position ${next.indexOf(id) + 1} of ${next.length}`);
  };
  const show = (id: string, shown: boolean) => {
    const hidden = new Set(choice.hidden ?? []);
    if (shown) hidden.delete(id);
    else hidden.add(id);
    save({ ...choice, hidden: [...hidden] });
  };
  const pin = (target: string, pinned: boolean) => {
    try {
      save(withPin(choice, target, pinned));
    } catch (e) {
      setError(String(e));
    }
  };
  const onRowKey = (id: string) => (e: KeyboardEvent<HTMLLIElement>) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    move(id, e.key === "ArrowUp" ? -1 : 1);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-bar-row="${CSS.escape(id)}"]`)?.focus());
  };
  const onDrop = (before: string) => (e: DragEvent) => {
    e.preventDefault();
    if (dragging && dragging !== before) order(dropInBar(ids, dragging, before));
    setDragging(undefined);
  };

  const q = query.trim().toLocaleLowerCase();
  const pinned = new Set(choice.pins ?? []);
  const candidates = pinCandidates().filter((c) => !q || `${c.title} ${c.plugin ? pluginName(c.plugin) : "command"}`.toLocaleLowerCase().includes(q));
  const groups = new Map<string, ResolvedPin[]>();
  for (const c of candidates) {
    const group = c.plugin ? pluginName(c.plugin) : "Commands";
    groups.set(group, [...(groups.get(group) ?? []), c]);
  }

  return (
    <div className="kx-bar-editor">
          {workspaceId && (
            <div className="kx-segmented kx-layout-segmented" role="radiogroup" aria-label="Applies to">
              <button type="button" role="radio" aria-checked={scope === "app"} onClick={() => setScope("app")}>All workspaces</button>
              <button type="button" role="radio" aria-checked={scope === "workspace"} onClick={() => setScope("workspace")}>Only {workspaceName ?? "this workspace"}</button>
            </div>
          )}
          {scope === "workspace" && own && (
            <button type="button" className="kx-link-button" onClick={() => void choose({ workspace: workspaceId, forgetWorkspace: true }).then(() => setScope("app")).catch((e) => setError(String(e)))}>
              Use the layout of all workspaces here
            </button>
          )}
          <ul className="kx-layout-activity kx-customise-list" aria-label={`${title} layout`}>
            {rows.map((row, index) => (
              <li
                key={row.id}
                tabIndex={0}
                data-bar-row={row.id}
                draggable
                data-dragging={dragging === row.id || undefined}
                aria-label={`${row.title}, ${row.hidden ? "hidden" : "shown"}, ${index + 1} of ${rows.length}`}
                onKeyDown={onRowKey(row.id)}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  setDragging(row.id);
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={onDrop(row.id)}
                onDragEnd={() => setDragging(undefined)}
              >
                <input type="checkbox" className="kx-switch" aria-label={`Show ${row.title}`} checked={!row.hidden} onChange={(e) => show(row.id, e.target.checked)} />
                <Icon name={row.icon} size={16} />
                <span>
                  {row.title}
                  <small className="kx-customise-detail">{row.detail}</small>
                </span>
                <span className="kx-layout-activity-moves">
                  {row.pin && (
                    <button type="button" aria-label={`Unpin ${row.title}`} title="Unpin" onClick={() => pin(row.pin!, false)}>
                      <Icon name="close" size={10} />
                    </button>
                  )}
                  <button type="button" aria-label={`Move ${row.title} up`} title="Move up" disabled={index === 0} onClick={() => move(row.id, -1)}>
                    <Icon name="chevronUp" size={12} />
                  </button>
                  <button type="button" aria-label={`Move ${row.title} down`} title="Move down" disabled={index === rows.length - 1} onClick={() => move(row.id, 1)}>
                    <Icon name="chevronDown" size={12} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <h3 className="kx-customise-heading">Pin to {title}</h3>
          <input type="search" className="kx-customise-search" placeholder="Search actions and commands" aria-label="Search actions and commands" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="kx-customise-candidates">
            {[...groups].map(([group, list]) => (
              <section key={group} aria-label={group}>
                <h4>{group}</h4>
                <ul className="kx-layout-activity">
                  {list.map((c) => (
                    <li key={c.target}>
                      <input type="checkbox" className="kx-switch" aria-label={`Pin ${c.title}`} checked={pinned.has(c.target)} onChange={(e) => pin(c.target, e.target.checked)} />
                      <Icon name={c.icon} size={16} />
                      <span>{c.title}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {!groups.size && <p className="kx-customise-empty">Nothing matches “{query.trim()}”</p>}
          </div>
          {error && (
            <p className="kx-customise-error" role="alert">
              <Icon name="warning" size={12} /> {error}
            </p>
          )}
    </div>
  );
}
