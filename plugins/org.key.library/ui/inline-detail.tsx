// L11: an item's details opened under its row (or after its line of cards) when the tab is too
// narrow for the list and the details side by side. The same `ItemDetail`, sized "inline", with
// a compact header and the three things one does next: Open, Open Beside, Copy reference.
import { ItemDetail, type DetailItem } from "./item-detail";
import { copyCitation, openItemAt, shellContext } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { isPluginEnabled } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export interface InlineDetailProps {
  item: DetailItem;
  /** Open in a tab (the host's own open, e.g. the library's, which also prioritises indexing). */
  onOpen?: () => void;
  invoke?: Invoke;
  workspaceId?: string;
}

export function InlineDetail({ item, onOpen, invoke: invokeProp, workspaceId: workspaceProp }: InlineDetailProps) {
  const shell = shellContext();
  const invoke = invokeProp ?? shell.invoke;
  const workspaceId = workspaceProp ?? shell.workspaceId;
  const cites = item.kind === "source" && isPluginEnabled("org.key.citations");
  const actions = (
    <>
      <button type="button" className="kx-inline-action" onClick={() => (onOpen ? onOpen() : openItemAt(item, "tab", item.title, workspaceId, invoke))}>
        <Icon name="arrowRight" size={13} aria-hidden /> Open
      </button>
      <button type="button" className="kx-inline-action" onClick={() => openItemAt(item, "split", item.title, workspaceId, invoke)}>
        <Icon name="split" size={13} aria-hidden /> Open beside
      </button>
      {cites && invoke && workspaceId && (
        <button type="button" className="kx-inline-action" onClick={() => void copyCitation(invoke, workspaceId, [item])}>
          <Icon name="cite" size={13} aria-hidden /> Copy reference
        </button>
      )}
    </>
  );
  return <ItemDetail item={item} size="inline" actions={actions} invoke={invoke} workspaceId={workspaceId} />;
}
