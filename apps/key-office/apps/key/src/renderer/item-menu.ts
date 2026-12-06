// The item context menu's first-party entries, contributed to `item/context` by the plugins
// that own them (contributions/menus.ts). Every view's right-click, Quick Look's menu button,
// the relation map and the entity choices draw from these entries; a view adds its own entries
// above them (`itemMenuEntries(items, extra)`).
import { copyCitation, copyInTextCitation, copyItemLink, openItemAt, shellContext } from "./item-actions";
import { shareItems } from "./share/share";
import type { Invoke } from "./library-api";
import type { ItemLink } from "./item-link";
import { contributedMenu, contributeMenu, joinSections, menuRows, type MenuQuery, type MenuRow } from "./contributions/menus";
import type { WhenContext } from "./contributions/when";
import { selectionActionsFor } from "./selection-actions";
import { quickLook, sendTo, showInInspector } from "./item-ui";

/** People, venues, topics and tags: an entity offers the library's Search library and Open
 *  overview (plugins/org.key.library/ui/item-menu.ts) in place of Open. */
const ENTITY_KINDS = new Set<string>(["person", "venue", "topic", "tag"]);
export const isEntityKind = (kind: string): kind is "person" | "venue" | "topic" | "tag" => ENTITY_KINDS.has(kind);

export interface ItemMenuContext {
  items: { item: ItemLink; title: string }[];
  /** The element it was asked for on (Quick Look grows from it; entity search filters there). */
  from?: Element | null;
  workspaceId?: string;
  invoke?: Invoke;
}

/** The context keys the item menu's when-conditions see. */
export function itemWhenContext({ items, workspaceId, invoke }: ItemMenuContext): WhenContext {
  const whole = items.filter(({ item }) => item.kind === "source" && !item.anchor).length;
  return {
    "item.kind": items[0]?.item.kind ?? null,
    "item.isEntity": !!items[0] && ENTITY_KINDS.has(items[0].item.kind),
    "selection.count": items.length,
    "selection.hasSource": items.some(({ item }) => item.kind === "source"),
    "selection.wholeSources": whole,
    "selection.allWholeSources": items.length > 0 && whole === items.length,
    // Highlights (a source at one of its highlights): what can be promoted to an idea (R9).
    "selection.allHighlights": items.length > 0 && items.every(({ item }) => item.kind === "source" && !!item.anchor?.startsWith("highlight:")),
    "selection.trashable": items.length > 0 && items.every(({ item }) => !item.anchor && (item.kind === "source" || item.kind === "note")),
    "workspace.open": !!workspaceId,
    "workspace.invoke": !!invoke && !!workspaceId,
  };
}

const dragged = ({ items }: ItemMenuContext) => items.map(({ item, title }) => ({ ...item, title }));
export const ONE_ENTITY = "item.isEntity && selection.count == 1";

// Open (an entity offers the library's two choices instead).
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "item.open", title: "Open", icon: "arrowRight", group: "open", order: 2, when: `!(${ONE_ENTITY})` }, { run: ({ items: [first] }) => openItemAt(first.item, "tab", first.title), shortcut: { key: "↩" } });
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "selection.open-beside", title: "Open beside", icon: "split", group: "open", order: 3 }, { run: ({ items: [first] }) => openItemAt(first.item, "split", first.title) });
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "selection.quick-look", title: "Quick Look", icon: "quickLook", group: "open", order: 4 }, { run: ({ items: [first], from }) => quickLook({ ...first.item, title: first.title }, { from: from ?? undefined }) });

// Copy and share.
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "copy-link", title: "Copy link", icon: "link", group: "copy", order: 0 }, { label: ({ items }) => (items.length > 1 ? `Copy ${items.length} links` : "Copy link"), run: ({ items }) => void copyItemLink(items) });
contributeMenu<ItemMenuContext>("org.key.citations", { menu: "item/context", action: "copy-citation", title: "Copy reference", icon: "cite", group: "copy", order: 1, when: "selection.hasSource" }, { run: ({ items, invoke, workspaceId }) => invoke && workspaceId && void copyCitation(invoke, workspaceId, items.map((i) => i.item)) });
contributeMenu<ItemMenuContext>("org.key.citations", { menu: "item/context", action: "copy-in-text", title: "Copy in-text citation", icon: "cite", group: "copy", order: 2, when: "selection.hasSource" }, { run: ({ items, invoke, workspaceId }) => invoke && workspaceId && void copyInTextCitation(invoke, workspaceId, items.map((i) => i.item)) });
// Every way to send, export or copy it, in one place (renderer/share).
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "share", title: "Share…", icon: "share", group: "copy", order: 4 }, { run: ({ items, workspaceId }) => void shareItems(items, workspaceId), shortcut: { native: "share" } });

// Send and inspect.
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "send-to", title: "Send to canvas or note…", icon: "send", group: "send", order: 0 }, { run: (cx) => sendTo(dragged(cx)) });
contributeMenu<ItemMenuContext>("org.key.shell", { menu: "item/context", action: "selection.inspect", title: "Show in inspector", icon: "panelRight", group: "send", order: 1 }, { run: (cx) => showInInspector(dragged(cx)), shortcut: { command: "inspector" } });

/** The item menu's rows for these items, in the shell's group order. */
export function itemMenuRows(items: ItemMenuContext["items"], from?: Element | null, query?: MenuQuery): MenuRow[][] {
  const { invoke, workspaceId } = shellContext();
  const cx: ItemMenuContext = { items, from, workspaceId, invoke };
  const when = itemWhenContext(cx);
  const section = (group: string) => (query?.groups && !query.groups.includes(group) ? [] : menuRows(contributedMenu("item/context", when, { groups: [group], ...(query?.actions ? { actions: query.actions } : {}) }), cx));
  // Actions other features register for selected sources (selection-actions.ts).
  const selection = workspaceId && when["selection.allWholeSources"] && !query
    ? selectionActionsFor({ workspaceId, sourceIds: items.map(({ item }) => item.id) }).map((a) => ({ label: a.label, ...(a.icon ? { icon: a.icon } : {}), run: () => void a.run({ workspaceId, sourceIds: items.map(({ item }) => item.id) }) }))
    : [];
  // Sandboxed plugins' entries (plugin-ui/register.tsx) sit together above Trash.
  return [section("open"), section("copy"), selection, section("send"), section("plugins"), section("trash")];
}

/** The actions every item has; `extra` comes first (a view's own, like Remove from canvas). */
export function itemMenuEntries(items: ItemMenuContext["items"], extra: MenuRow[] = [], from?: Element | null): MenuRow[] {
  return joinSections([extra, ...itemMenuRows(items, from)]);
}

/** Only some of an item's entries (the relation map's Open and Open beside, an entity's choices). */
export function itemMenuSubset(items: ItemMenuContext["items"], actions: readonly string[], from?: Element | null): MenuRow[] {
  return itemMenuRows(items, from, { actions }).flat();
}
