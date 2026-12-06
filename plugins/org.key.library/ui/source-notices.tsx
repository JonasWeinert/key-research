import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
// Notices at the top of a source's page: a retraction, withdrawal, expression of concern or
// correction (OpenAlex's flag and Crossref's notices, which carry the Retraction Watch
// data), with the notice's link and a per-source "Not a concern"; and the other versions
// of the work it is linked to (a preprint and its published version); and the details another
// place gave for it that disagree with the library's (the source move, source-move.ts), to take
// or set aside in the metadata sheet.
import { useEffect, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import type { Invoke, Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { NOTICE_LABEL, retractionOf } from "./library-hygiene";
import "../../../apps/key-office/apps/key/src/renderer/hygiene.css";
import { Explain } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";


export function RetractionNotice({ invoke, workspaceId, source, onChanged }: { invoke: Invoke; workspaceId: string; source: Source; onChanged: () => void }) {
  const flag = retractionOf(source);
  const kind = source.retractionKind;
  const notice = source.retractionNotice;
  // The notice is what lookups found and keeps showing; dismissing it is org.key.metadata's.
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  const dismiss = (dismissed: boolean) =>
    void lookups?.action("metadata.retraction.dismiss", { ids: [source.id], dismissed, workspaceId }).then(() => {
      onChanged();
      libraryChanged();
    });
  const link = notice && (
    <a href={`https://doi.org/${notice}`} target="_blank" rel="noreferrer">
      {NOTICE_LABEL[kind ?? ""] ?? "Notice"}
      {source.retractionDate ? ` (${source.retractionDate})` : ""}
    </a>
  );
  if (flag)
    return (
      <div className="kx-retracted" role="alert">
        <Icon name="retracted" size={14} />
        {flag}
        <span>
          {kind ? "Crossref and Retraction Watch list a notice for this work. " : "OpenAlex lists this work as retracted. "}
          {link}
          {link ? ". " : ""}Check before citing it. <Explain help="retraction.what" label="What does this mean?" />
        </span>
        {lookups && (
          <button title="Not a concern for this source (stops flagging it)" onClick={() => dismiss(true)}>
            Dismiss
          </button>
        )}
      </div>
    );
  // A correction or erratum, or a dismissed flag: shown quietly.
  if (kind && notice && !source.retractionDismissed)
    return (
      <div className="kx-retracted" data-tone="info" role="note">
        <Icon name="info" size={14} />
        {NOTICE_LABEL[kind] ?? "Notice"}
        <span>This work has a published {NOTICE_LABEL[kind]?.toLowerCase() ?? "notice"}: {link}.</span>
      </div>
    );
  return null;
}

/** "N details differ from where this was added · Review…": opens the sheet in conflicts mode. */
export function ConflictsLine({ invoke, workspaceId, sourceId, onReview }: { invoke: Invoke; workspaceId: string; sourceId: string; onReview: () => void }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () =>
      void libraryAction("library.source.conflicts", { workspaceId, id: sourceId })
        .then((p) => live && setCount(p.changes.length))
        .catch(() => live && setCount(0));
    read();
    const off = onLibraryChanged(read);
    return () => {
      live = false;
      off();
    };
  }, [invoke, workspaceId, sourceId]);
  if (!count) return null;
  return (
    <div className="kx-versions kx-conflicts-line" role="status">
      <Icon name="info" size={13} />
      <span>{count === 1 ? "1 detail differs from where this source was added again." : `${count} details differ from where this source was added again.`}</span>
      <button onClick={onReview}>Review…</button>
    </div>
  );
}

export function VersionsLine({ invoke, workspaceId, sourceId }: { invoke: Invoke; workspaceId: string; sourceId: string }) {
  const [versions, setVersions] = useState<Source[]>([]);
  useEffect(() => {
    let live = true;
    void libraryAction("library.version.list", { id: sourceId, workspaceId })
      .then((v) => live && setVersions(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, sourceId]);
  if (!versions.length) return null;
  return (
    <div className="kx-versions">
      <Icon name="layers" size={13} />
      <span>{versions.length === 1 ? "Other version:" : "Other versions:"}</span>
      {versions.map((v) => (
        <button key={v.id} onClick={() => void shellUi.openSource({ workspaceId, sourceId: v.id, title: v.title || "Untitled", read: false })}>
          {v.title || "Untitled"}
          {v.year ? ` (${v.year}${v.itemType === "preprint" ? ", preprint" : ""})` : ""}
        </button>
      ))}
    </div>
  );
}
