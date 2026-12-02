// The library's "Manage tags" entry points open the tag manager.
import { TagManager } from "./tag-manager-open";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export default function TagManagerDialog({ invoke, workspaceId, onClose, onSaved, focus }: { invoke: Invoke; workspaceId?: string; onClose: () => void; onSaved: () => void; focus?: string }) {
  if (!workspaceId) return null;
  return (
    <TagManager
      invoke={invoke}
      workspaceId={workspaceId}
      focus={focus}
      onClose={() => {
        onSaved();
        onClose();
      }}
    />
  );
}

/** The library list's tag manager sheet (it was PropertySheets.tsx's). */
export function TagManagerSheet({ invoke, workspaceId, onClose, onSaved }: { invoke: Invoke; workspaceId: string; onClose: () => void; onSaved: () => void }) {
  return <TagManagerDialog invoke={invoke} workspaceId={workspaceId} onClose={onClose} onSaved={onSaved} />;
}
