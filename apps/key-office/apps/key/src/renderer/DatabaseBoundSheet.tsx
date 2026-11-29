import { toast } from "./item-actions";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import type { DatabaseRef } from "./database-client";
import type { Invoke } from "./library-api";

export function DatabaseBoundSheet({ invoke, workspaceId, onSave, onClose }: {
  invoke: Invoke; workspaceId: string; onSave: (subjects: DatabaseRef[]) => Promise<void>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return <GlobalDrawer presentation="sheet" label="Add from library" onClose={onClose} busy={busy}>
    <div className="key-db-column-sheet"><h2>Add from library</h2><p>Choose whole items to add as rows.</p>
      <DatabaseRelationEditor column={{ id: "subject", name: "library", type: "relation", config: { kinds: ["source", "note", "canvas", "record", "file", "person", "venue", "topic", "tag"] } }} value={[]} invoke={invoke} workspaceId={workspaceId} allowAnchors={false} commitOnTab={false} disabled={busy} onMove={() => {}} onCancel={onClose} onSave={subjects => {
        if (busy) return;
        if (!subjects.length) { onClose(); return; }
        setBusy(true);
        void onSave(subjects).then(onClose).catch(reason => toast("Could not add these items. Try again.")).finally(() => setBusy(false));
      }} />
    </div>
  </GlobalDrawer>;
}
