// org.key.discovery in the renderer (docs/architecture/plugin-packages.md): loaded by the shell
// from the packages' ui/index.tsx, never imported. The Discovery map tab (roadmap L10), the
// palette's Open Discovery Map and the item menu's Show on Discovery Map for selected sources.
// Switched off, all of it goes at once (an open map tab says the plugin is off) and comes back
// when it is switched on.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import type { ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { openDiscoveryMap, seedsOf } from "./open";

const OWNER = "org.key.discovery";
const DiscoveryMap = lazyComponent(() => import("./DiscoveryMap").then((m) => m.DiscoveryMap));

contributeView<{ key?: string }>(OWNER, { id: "discovery", title: "Discovery map", icon: "citationMap", opens: [], ui: { kind: "native", component: "discovery" } }, ({ workspaceId, viewId, spec }) => (
  <DiscoveryMap workspaceId={workspaceId} viewId={viewId} seeds={seedsOf(spec.key)} />
));

const wholeSources = ({ items }: ItemMenuContext) => items.filter(({ item }) => item.kind === "source" && !item.anchor).map(({ item }) => item.id);

contributeMenu<ItemMenuContext>(OWNER, { menu: "item/context", action: "discovery-show", title: "Show on Discovery Map", icon: "citationMap", group: "open", order: 6, when: "selection.wholeSources > 0 && workspace.open" }, {
  keywords: "citation network map litmaps connected papers cites cited by related",
  run: (cx) => cx.workspaceId && openDiscoveryMap(cx.workspaceId, wholeSources(cx)).catch((e) => toast(String(e))),
  shortcut: false,
});
contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "discovery-open", title: "Open Discovery Map", icon: "citationMap", order: 92, when: "workspace.open" }, {
  keywords: "citation network map litmaps connected papers cites cited by related",
  run: ({ workspaceId }) => workspaceId && openDiscoveryMap(workspaceId, []).catch((e) => toast(String(e))),
});
