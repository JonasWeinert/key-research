// The inspector: a panel at the window's right edge that follows whatever is selected
// (a library row, a canvas card, the focused note) and shows it in place — its preview,
// details, a source's notes and highlights, and what links to it — without opening it.
import { Icon } from "./icons";
import { copyCitation, copyItemLink, openItemAt } from "./item-actions";
import { setItemDrag, type DraggedItem } from "./item-link";
import { ItemBody, ItemHeader, sendTo, useItemInfo } from "./item-ui";
import type { Invoke } from "./library-api";
import "./inspector.css";
import "./inspector-tabs.css";
import { withShortcut } from "./contributions/shortcuts";
import { DocumentSections, InspectorSections, inspectorWhenContext, type InspectorContext } from "./contributions/inspector";
import { StackedPanels, usePanels } from "./contributions/panels";
import { ContributedToolbar, contributeToolbarButton, type ToolbarBinding } from "./contributions/toolbar";

// The card's toolbar: Open, Beside, Copy link, Copy citation (sources) and Send to.
const button = (action: string, title: string, icon: string | null, order: number, binding: ToolbarBinding<InspectorContext>, when?: string) =>
  contributeToolbarButton<InspectorContext>(action.startsWith("copy-citation") ? "org.key.citations" : "org.key.shell", { action, title, icon, group: "inspector", order, ...(when ? { when } : {}) }, binding);
button("item.open", "Open", null, 0, { show: "label", run: ({ item, info }) => openItemAt(item, "tab", info.title) });
button("selection.open-beside", "Beside", "split", 1, { show: "both", run: ({ item, info }) => openItemAt(item, "split", info.title) });
button("copy-link", "Copy link", "link", 2, { show: "icon", hint: "Copy link", ariaLabel: "Copy link", run: ({ items }) => void copyItemLink(items.map((i) => ({ item: i, title: i.title }))) });
button("copy-citation", "Copy citation", "quote", 3, { show: "icon", hint: "Copy citation", ariaLabel: "Copy citation", run: ({ invoke, workspaceId, items }) => void copyCitation(invoke, workspaceId, items) }, "item.isSource");
button("send-to", "Send to", "arrowRight", 4, { show: "icon", hint: "Send to a canvas or note", ariaLabel: "Send to", run: ({ items }) => sendTo(items) });

/** `documentViewId`: the inspector shows a document tab (what it is, or nothing else selected):
 *  its Info section comes with it, in place of the editor's File › Info page. */
export default function Inspector({ invoke, workspaceId, items, onClose, documentViewId, content }: { invoke: Invoke; workspaceId?: string; items: DraggedItem[]; onClose: () => void; documentViewId?: string; content?: { section?: string } }) {
  const item = items[0];
  // Panels placed at `inspector` stack under the card, whatever is selected.
  const panels = usePanels("inspector", { view: String(content?.section ?? "home") });
  const panelCx = workspaceId ? { workspaceId, content, documentViewId, selection: items.map((i) => i.id).filter((id): id is string => typeof id === "string") } : undefined;
  const panelsEl = panelCx && <StackedPanels state={panels} cx={panelCx} />;
  // Panels drawn as the inspector's tabs (Info | Agent): the open one fills it.
  const tabs = workspaceId ? panels.here.filter((p) => p.native.tab) : [];
  const tab = tabs.find((p) => panels.isOpen(p.data.id));
  const choose = (id: string | null) => tabs.forEach((p) => (p.data.id === id ? panels.open(p.data.id) : panels.close(p.data.id)));
  const info = useItemInfo(invoke, workspaceId, item);
  const cx: InspectorContext | undefined = item && workspaceId && info ? { invoke, workspaceId, item, items, info, documentViewId } : undefined;
  return (
    <aside className="kx-inspector-panel key-ui-root" aria-label="Inspector" data-no-preview>
      <div className="kx-inspector-panel-bar">
        {tabs.length ? (
          <div className="kx-inspector-tabs" role="tablist" aria-label="Inspector">
            <button type="button" role="tab" aria-selected={!tab} className="kx-inspector-tab" onClick={() => choose(null)}>
              {items.length > 1 && !tab ? `Info · ${items.length}` : "Info"}
            </button>
            {tabs.map((p) => (
              <button key={p.data.id} type="button" role="tab" aria-selected={tab === p} className="kx-inspector-tab" onClick={() => choose(p.data.id)}>
                {p.data.title}
              </button>
            ))}
          </div>
        ) : (
          <span>{items.length > 1 ? `${items.length} selected` : "Inspector"}</span>
        )}
        <button className="kx-icon-button" aria-label="Close inspector" title={withShortcut("Close", "inspector")} onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      {tab && panelCx ? (
        <div className="kx-inspector-tab-body" role="tabpanel" aria-label={tab.data.title}>
          {tab.native.render({ ...panelCx, close: () => choose(null) })}
        </div>
      ) : !item && documentViewId ? (
        <>
          <DocumentSections invoke={invoke} workspaceId={workspaceId} documentViewId={documentViewId} fallback={<p className="kx-inspector-placeholder">Select a source, note, highlight or card to see it here.</p>} />
          {panelsEl}
        </>
      ) : !item || !workspaceId ? (
        panels.shown.length && panelsEl ? <div className="kx-inspector-panel-scroll">{panelsEl}</div> : <p className="kx-inspector-placeholder">Select a source, note, highlight or card to see it here.</p>
      ) : !info ? (
        <div className="kx-skeleton-line" />
      ) : (
        <div className="kx-inspector-panel-scroll">
          <div
            className="kx-inspector-card"
            draggable={info.exists}
            onDragStart={(e) => setItemDrag(e.dataTransfer, items)}
            title="Drag onto a canvas, into a note or onto a collection"
          >
            <ItemHeader info={info} />
            <div className="kx-inspector-actions">
              <ContributedToolbar group="inspector" when={inspectorWhenContext(cx!)} cx={cx!} />
            </div>
            <div className="kx-inspector-preview">
              <ItemBody info={info} invoke={invoke} workspaceId={workspaceId} />
            </div>
          </div>
          <InspectorSections cx={cx!} />
          {panelsEl}
        </div>
      )}
    </aside>
  );
}
