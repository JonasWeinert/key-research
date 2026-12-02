// The library's side of Zotero's marks: which sources and collections came from Zotero is the
// library's own data (`origin`, `originKey`); the marks themselves and the sync they describe are
// org.key.zotero's, reached through its `org.key.zotero.marks` seam. With Zotero switched off
// nothing here draws.
import { useEffect, useState } from "react";
import type { ZoteroMarks } from "../../org.key.zotero/ui/api";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { Collection, Invoke, Source, ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const SEAM = "org.key.zotero.marks";

export const isZoteroSource = (source: Pick<Source, "origin">) => source.origin === "zotero";
export const isZoteroCollection = (collection: Pick<Collection, "originKey">) => !!collection.originKey?.startsWith("zotero:");

/** Zotero's marks while its plugin is on. */
export const useZoteroMarks = () => useSeam<ZoteroMarks>(SEAM);

/** The workspace's Zotero sync, or null when it has none (or Zotero is switched off). */
export function useZoteroSync(invoke: Invoke, workspaceId?: string) {
  const marks = useZoteroMarks();
  const [status, setStatus] = useState<ZoteroSyncStatus | null>(null);
  useEffect(() => {
    if (!marks || !workspaceId) return setStatus(null);
    return marks.watch(workspaceId, setStatus);
  }, [marks, invoke, workspaceId]);
  return status;
}

export const syncTitle = (status: ZoteroSyncStatus | null, what: string) => seam<ZoteroMarks>(SEAM)?.syncTitle(status, what) ?? "";

export function ZoteroMark(props: { status: ZoteroSyncStatus | null; what?: string; size?: number; className?: string }) {
  const marks = useZoteroMarks();
  return marks ? <marks.Mark {...props} /> : null;
}

export function ZoteroSourceLine(props: { source: Source; status: ZoteroSyncStatus | null }) {
  const marks = useZoteroMarks();
  return marks ? <marks.SourceLine {...props} /> : null;
}
