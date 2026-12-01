// org.key.bibtex's automatic exports in the renderer: the Auto-export section of Workspace
// Settings › Citations & export, the status bar's item while an export fails, and the
// `org.key.bibtex.autoExport` seam the export sheet's "Keep exported…" uses. All of it leaves
// with the plugin, so nothing offers an export the kernel would refuse.
import { useEffect, useRef, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { StatusItem } from "../../../apps/key-office/apps/key/src/shared/status-items";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import type { AutoExportTarget, BibExportSeam } from "../../../apps/key-office/apps/key/src/renderer/BiblioSheets";
import type { AutoExportSeam } from "./api";
import "../../../apps/key-office/apps/key/src/renderer/biblio.css";

/** Tells the status item and Settings that the exports changed. */
const changed = () => window.dispatchEvent(new CustomEvent("key:autoexport-changed"));

export const autoExportSeam: AutoExportSeam = {
  keep: async (workspaceId, target) => {
    const saved = await libraryAction("library.autoExport.save", { workspaceId, target: { id: "", ...target } });
    changed();
    return saved;
  },
};

const ago = (at?: number | null) => {
  if (!at) return "never";
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString();
};

/** Workspace Settings › Citations & export: the files kept exported, after the key pattern. */
export function AutoExportSettings({ workspaceId }: { workspaceId?: string }) {
  const exporter = useSeam<BibExportSeam>("org.key.citations.export");
  const [targets, setTargets] = useState<AutoExportTarget[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const load = () => {
    if (!workspaceId) return;
    void libraryAction("library.autoExport.targets", { workspaceId }).then(setTargets);
    void libraryAction("library.collection.list", { workspaceId }).then(setCollections);
  };
  useEffect(load, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = setInterval(() => workspaceId && void libraryAction("library.autoExport.targets", { workspaceId }).then(setTargets).catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [workspaceId]);
  const names = new Map(collections.map((c) => [c.id, c.name]));
  const formatLabel = Object.fromEntries((exporter?.formats ?? []).map(([id, label]) => [id, label]));
  return (
    <Group
      title="Auto-export"
      footer="Key rewrites each file a moment after the library changes, only when its contents change, keeping entries in key order so git and Overleaf diffs stay small. For Overleaf, keep the file in a folder synced with Dropbox or a clone of the project's git repository."
    >
      {targets.length === 0 && <Row label="No files are kept exported" detail="Export a library or collection and choose “Keep exported…”." />}
      {targets.map((t) => (
        <Row
          key={t.id}
          label={
            <>
              {t.path.split("/").pop()} <small className="kx-settings-tag">{formatLabel[t.format] ?? t.format}</small>
            </>
          }
          detail={
            t.lastError ? (
              <span className="kx-citekey-error">{t.lastError}</span>
            ) : (
              `${t.collectionId ? names.get(t.collectionId) ?? "Collection" : "Whole library"} · ${t.count?.toLocaleString() ?? "–"} entries · written ${ago(t.lastWritten)} · ${t.path.replace(/^\/Users\/[^/]+/, "~")}`
            )
          }
        >
          <button className="kx-settings-button" onClick={() => void libraryAction("library.autoExport.run", { workspaceId: workspaceId!, id: t.id }).then((all) => (setTargets(all), changed()))}>
            Write now
          </button>
          <button className="kx-settings-button" aria-label={`Show ${t.path} in Finder`} onClick={() => void shellUi.revealPath(t.path)}>
            <Icon name="folder" size={12} />
          </button>
          <button
            className="kx-settings-button"
            aria-label={`Stop exporting to ${t.path}`}
            onClick={() => void libraryAction("library.autoExport.remove", { workspaceId: workspaceId!, id: t.id }).then(() => (load(), changed()))}
          >
            Stop
          </button>
        </Row>
      ))}
      {exporter && (
        <Row label="Add a file">
          <button className="kx-settings-button" onClick={() => exporter.open({ workspaceId })}>
            Export…
          </button>
        </Row>
      )}
    </Group>
  );
}

/** A status bar item while an auto-export fails. */
export function useAutoExportStatus(workspaceId?: string): StatusItem | undefined {
  const [failing, setFailing] = useState<AutoExportTarget[]>([]);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => {
    if (!workspaceId) return;
    const check = () =>
      void libraryAction("library.autoExport.targets", { workspaceId })
        .then((targets) => setFailing(targets.filter((t) => t.lastError)))
        .catch(() => {});
    check();
    timer.current = setInterval(check, 15_000);
    window.addEventListener("key:autoexport-changed", check);
    return () => {
      clearInterval(timer.current);
      window.removeEventListener("key:autoexport-changed", check);
    };
  }, [workspaceId]);
  if (!failing.length) return undefined;
  const name = failing[0].path.split("/").pop();
  return {
    id: "autoexport",
    label: failing.length === 1 ? `Export to ${name} failed` : `${failing.length} auto-exports failed`,
    tone: "error",
    title: `${failing.map((t) => `${t.path}: ${t.lastError}`).join("\n")}\n\nOpen Workspace Settings › Citations & export`,
    priority: 60,
  };
}
