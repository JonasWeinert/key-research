// org.key.ideas in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The Ideas view (a saved notes view: the notes of
// kind idea), its place in the activity bar and the palette, and the `org.key.ideas.promote` seam
// the readers and the Highlights view draw Promote to Idea, Add to Idea… and the promoted marks
// from. Turned off, all of it goes at once and ideas stay notes.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { IdeaChooser, IdeaMenuHost, openIdeaMenu, promote, promoted } from "./promote";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import type { ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { onIdeasChanged } from "./actions";
import type { IdeasPromote } from "./api";

const OWNER = "org.key.ideas";
const IdeasPage = lazyComponent(() => import("./IdeasPage").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "ideas", title: "Ideas", icon: "idea", opens: ["ideas"], ui: { kind: "native", component: "ideas" } }, ({ workspaceId }) => <IdeasPage workspaceId={workspaceId} />);

contributeActivityItem(OWNER, { id: "ideas", title: "Ideas", icon: "idea", order: 550, when: "workspace.open" }, {
  current: (cx) => cx.section === "ideas",
  run: (cx) => cx.openContent({ section: "ideas", workspaceId: cx.workspaceId }),
});

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "ideas", title: "Ideas", icon: "idea", group: PALETTE_LEAD, order: 85 }, {
  run: ({ workspaceId }) => {
    if (!workspaceId) throw Error("Choose a workspace to see its ideas.");
    return shellUi.openContent({ section: "ideas", workspaceId });
  },
});

// R9: the item menu's Promote to Idea… for highlights (the Highlights view's rows, a highlight
// dragged or linked anywhere an item menu shows).
contributeHost(OWNER, { id: "idea-menu", slot: "app.end", order: 50 }, { render: () => <IdeaMenuHost /> });
contributeMenu<ItemMenuContext>(OWNER, { menu: "item/context", action: "promote-to-idea", title: "Promote to Idea…", icon: "idea", group: "send", order: 2, when: "selection.allHighlights && workspace.invoke" }, {
  run: ({ items, workspaceId, from }) => {
    const annotationIds = items.map(({ item }) => item.anchor!.slice("highlight:".length));
    if (workspaceId) openIdeaMenu({ workspaceId, annotationIds, anchor: from?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0) });
  },
});

export type { IdeasPromote };
provideSeam<IdeasPromote>(OWNER, "org.key.ideas.promote", { promote, IdeaChooser, promoted, onChange: onIdeasChanged });
