// The library's parts of Workspace Settings: its General page's "Adding sources" and "Organise"
// groups, "Possible duplicate people" on Indexing & lookups, and its own pages Markdown export
// and Files, and History (history-settings.tsx). The shell draws the first two where it always did (contributeSettingsSection); the
// pages come right after Citations & export. All of it leaves while the library is off.
import { useCallback, useEffect, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import type { SettingsPageContext } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { contributeSettingsPage, contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { ADD_MODES } from "./add-from-source";
import { MarkdownExportSettings } from "./markdown-export";
import { FileSettings } from "./file-names";
import { HistorySettingsPage } from "./history-settings";
import { openHistory } from "./history-model";
import MergeReview from "./MergeReview";
import { openTagManager } from "./tag-manager-open";
import { CollectionPicker } from "./collection-picker";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const OWNER = "org.key.library";

/** General's library groups: where works added from a source go, and the workspace's tags. */
function LibraryGeneral({ ws, workspaceId, onClose }: { ws: NonNullable<SettingsPageContext["workspaceSettings"]>; workspaceId: string; onClose: () => void }) {
  return (
    <>
      <Group title="Adding sources">
        <Row label="Works added from a source" help="settings.libraries.add-from-source" detail="From its references, related works or a citation in its PDF: which collections they join.">
          <select
            className="kx-settings-select"
            aria-label="Where sources added from another source go"
            value={ws.state?.effective.addFromSource ?? "ask"}
            disabled={!ws.state}
            onChange={(e) => void ws.patch({ addFromSource: e.target.value as (typeof ADD_MODES)[number][0] })}
          >
            {ADD_MODES.map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="New imports go to" detail="Files, web pages, clips and identifiers you add without choosing a collection. The Inbox and Add to library start from it too.">
          <DefaultCollection ws={ws} workspaceId={workspaceId} />
        </Row>
      </Group>
      <Group title="Organise">
        <Row label="Tags" detail="Rename, merge and tidy this workspace’s tags.">
          <button
            className="kx-settings-button"
            onClick={() => {
              onClose();
              openTagManager(workspaceId);
            }}
          >
            Organise tags…
          </button>
        </Row>
      </Group>
    </>
  );
}

/** S4: the workspace's default collection for imports, picked with the collection picker. */
function DefaultCollection({ ws, workspaceId }: { ws: NonNullable<SettingsPageContext["workspaceSettings"]>; workspaceId: string }) {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [open, setOpen] = useState<HTMLElement | null>(null);
  useEffect(() => void libraryAction("library.collection.list", { workspaceId }).then(setCollections).catch(() => {}), [workspaceId]);
  const current = ws.state?.effective.defaultCollectionId ?? null;
  const name = collections.find((c) => c.id === current)?.name;
  const choose = (id: string | null) => {
    setOpen(null);
    void ws.patch({ defaultCollectionId: id });
  };
  return (
    <>
      <button className="kx-settings-button" aria-haspopup="dialog" aria-expanded={!!open} disabled={!ws.state} onClick={(e) => setOpen(open ? null : e.currentTarget)}>
        <Icon name="collection" size={12} /> {name ?? "The library only"}
      </button>
      {open && (
        <Popover anchor={open} label="New imports go to" onClose={() => setOpen(null)} width={260}>
          <CollectionPicker autoFocus none="The library only, no collection" collections={collections} selected={current ? [current] : []} onToggle={(id) => choose(id || null)} />
        </Popover>
      )}
    </>
  );
}

/** People whose names might be one person: reviewed side by side, merged only when the user says so. */
function PossibleDuplicates({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const [count, setCount] = useState<number>();
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    void libraryAction("library.person.merge.suggestions", { workspaceId })
      .then((list) => setCount(list.length))
      .catch(() => setCount(0));
  }, [invoke, workspaceId]);
  useEffect(load, [load]);
  return (
    <>
      <Row label="Possible duplicate people" help="settings.search.people" detail={count ? `${count} to review. Nothing is merged until you choose.` : "None to review"}>
        <button className="kx-settings-button" disabled={!count} onClick={() => setOpen(true)}>
          Review…
        </button>
      </Row>
      {open && (
        <MergeReview
          invoke={invoke}
          workspaceId={workspaceId}
          onClose={() => {
            setOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}

export function contributeLibrarySettings() {
  contributeSettingsSection(OWNER, "workspace", "workspace", "library", 10, ({ workspaceSettings, workspaceId, onClose }) =>
    workspaceSettings && workspaceId ? <LibraryGeneral ws={workspaceSettings} workspaceId={workspaceId} onClose={onClose ?? (() => {})} /> : null,
  );
  contributeSettingsSection(OWNER, "workspace", "indexing", "duplicates", 10, ({ invoke, workspaceId }) => (invoke && workspaceId ? <PossibleDuplicates invoke={invoke} workspaceId={workspaceId} /> : null));
  contributeSettingsPage(OWNER, "workspace", 2, { id: "markdown", label: "Markdown export", icon: "fileMarkdown", keywords: "obsidian logseq vault highlights annotations notes template front matter yaml sync pandoc", after: "citations" }, ({ invoke, workspaceId }) =>
    invoke && workspaceId ? <MarkdownExportSettings invoke={invoke} workspaceId={workspaceId} /> : null,
  );
  contributeSettingsPage(OWNER, "workspace", 2, { id: "files", label: "Files", icon: "file", keywords: "file names rename rules template mirror folder hard links finder devonthink ipad drag", after: "markdown" }, ({ invoke, workspaceId }) =>
    invoke && workspaceId ? <FileSettings invoke={invoke} workspaceId={workspaceId} /> : null,
  );
  contributeSettingsPage(OWNER, "workspace", 2, { id: "history", label: "History", icon: "changeHistory", keywords: "history changes undo roll back retention keep pinned checkpoints size", after: "files" }, ({ workspaceId, onClose }) =>
    workspaceId ? (
      <HistorySettingsPage
        workspaceId={workspaceId}
        onShowHistory={() => {
          onClose?.();
          void openHistory(workspaceId);
        }}
      />
    ) : null,
  );
}
