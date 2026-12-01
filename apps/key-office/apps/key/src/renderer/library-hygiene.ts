// Types and small helpers for the library's hygiene (key-store journal.rs, duplicates.rs,
// refresh.rs and retractions.rs): undo and redo, batch edits, duplicates and merging, and the
// field changes and retraction flags lookups store on sources. The lookups, updates and
// retraction checks themselves are org.key.metadata's (the seam `org.key.metadata.lookups`).
import { useEffect, useState } from "react";
import type { Invoke, Source } from "./library-api";
import { libraryAction } from "./actions-library";
import { useSeam } from "./contributions/seams";
import type { MetadataLookups } from "../../../../../../plugins/org.key.metadata/ui/api";

export interface JournalEntry {
  seq: number;
  kind: string;
  label: string;
  count: number;
  createdAt: number;
  ids: string[];
}
export interface Operation {
  affected: number;
  entry: JournalEntry | null;
}
export interface BatchEdit {
  patch?: Record<string, unknown>;
  tagsAdd?: string[];
  tagsRemove?: string[];
  collectionsAdd?: string[];
  collectionsRemove?: string[];
  formulas?: Record<string, unknown>;
  byHand?: boolean;
}

export type MatchKind = "exact" | "likely" | "version";
export interface DuplicateGroup {
  id: string;
  kind: MatchKind;
  score: number;
  reason: string;
  ids: string[];
  sources: Source[];
}
export interface DuplicateReport {
  groups: DuplicateGroup[];
  count: number;
  exactGroups: number;
  exactRemovable: number;
}
export interface MergeField {
  field: string;
  label: string;
  values: unknown[];
  choice: number;
  edited: boolean[];
}
export interface MergePreview {
  sources: Source[];
  fields: MergeField[];
  tags: string[];
  collections: string[];
  notes: number;
  annotations: number;
  files: number;
  blocked?: string | null;
}

export interface FieldChange {
  field: string;
  label: string;
  old: unknown;
  new: unknown;
  edited: boolean;
  selected: boolean;
}
export interface Published {
  doi: string;
  title?: string | null;
  venue?: string | null;
  year?: number | null;
  sourceId?: string | null;
}
export interface RefreshProposal {
  id: string;
  title: string;
  via?: string | null;
  changes: FieldChange[];
  published?: Published | null;
  error?: string | null;
}

export interface RetractionSummary {
  flagged: number;
  unseen: number;
  checked: number;
  items: { id: string; title: string; kind: string; notice?: string | null; flaggedAt?: number | null; retracted: boolean }[];
}

/** A source flagged as retracted (or under an expression of concern) the user has not dismissed. */
export function retractionOf(source: Pick<Source, "retracted"> & { retractionKind?: string | null; retractionDismissed?: number | null }) {
  if (source.retractionDismissed) return undefined;
  if (source.retracted === 1) return source.retractionKind === "withdrawal" ? "Withdrawn" : "Retracted";
  if (source.retractionKind === "withdrawal") return "Withdrawn";
  if (source.retractionKind === "expression_of_concern") return "Expression of concern";
  return undefined;
}

export const NOTICE_LABEL: Record<string, string> = {
  retraction: "Retraction notice",
  withdrawal: "Withdrawal notice",
  expression_of_concern: "Expression of concern",
  correction: "Correction",
  erratum: "Erratum",
  corrigendum: "Corrigendum",
  partial_retraction: "Partial retraction",
};

/** Undo or redo the latest library operation; answers the toast text ("Undo: Tag 14 sources"). */
export async function stepJournal(invoke: Invoke, workspaceId: string, undo: boolean): Promise<string | undefined> {
  const result = await libraryAction(undo ? "history.undo" : "history.redo", { workspaceId });
  if (!result.entry) return undo ? "Nothing to undo" : "Nothing to redo";
  return `${undo ? "Undo" : "Redo"}: ${result.entry.label}`;
}

/** A field value as one line of text. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value))
    return value
      .map((c) => {
        const creator = c as { family?: string; given?: string; literal?: string };
        return creator.literal || [creator.given, creator.family].filter(Boolean).join(" ");
      })
      .filter(Boolean)
      .join("; ");
  return String(value);
}

/** Duplicate and retraction counts for the status bar, polled gently while the library shows
 *  (retraction counts only while org.key.metadata is on). */
export function useHygiene(invoke: Invoke, workspaceId: string, active: boolean, refreshKey: unknown) {
  const [duplicates, setDuplicates] = useState<{ count: number; exactGroups?: number; exactRemovable?: number }>();
  const [retractions, setRetractions] = useState<RetractionSummary>();
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  useEffect(() => {
    if (!lookups) setRetractions(undefined);
    if (!active) return;
    let live = true;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      void libraryAction("library.duplicate.summary", { workspaceId })
        .then((d) => {
          if (!live) return;
          setDuplicates(d);
          // The first count is being worked out in the background: ask again shortly.
          if (d.pending) soon = setTimeout(load, 3000);
        })
        .catch(() => {});
      void lookups?.action("metadata.retraction.list", { workspaceId }).then((r) => live && setRetractions(r)).catch(() => {});
    };
    load();
    const timer = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(soon);
    };
  }, [invoke, workspaceId, active, refreshKey, lookups]);
  const reload = () => void lookups?.action("metadata.retraction.list", { workspaceId }).then(setRetractions).catch(() => {});
  return { duplicates, retractions, reload, markSeen: () => void lookups?.action("metadata.retraction.markSeen", { workspaceId }).then(reload) };
}
