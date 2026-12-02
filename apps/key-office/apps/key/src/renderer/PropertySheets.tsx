import { libraryAction } from "./actions-library";
// Sheets that act on library sources: typed property definitions (create, edit,
// rename, apply), agent fill, the tag manager and adding a reference by identifier.
import { useCallback, useEffect, useState } from "react";
import { useSeam } from "./contributions/seams";
import type { FillUi } from "../../../../../../plugins/org.key.fill/ui/api";
import { GlobalDialog } from "./GlobalDrawer";
import { Icon } from "./icons";
import type { Invoke, Source } from "./library-api";
import PropertyEditor, { type PropertyDraft } from "./PropertyEditor";
import { preparePropertyDraft, renamedOptions } from "./property-draft";
import { formulaEvaluator, formulaText } from "./formula";
import TagManagerDialog from "../../../../../../plugins/org.key.library/ui/TagManagerDialog";

/** The fill sheet, while org.key.fill is on (nothing while it is off). */
export function FillSheet(props: import("react").ComponentProps<FillUi["Sheet"]>) {
  const Sheet = useSeam<FillUi>("org.key.fill.ui")?.Sheet;
  return Sheet ? <Sheet {...props} /> : null;
}

export interface PropertyDefinition {
  name: string;
  type: "text" | "number" | "boolean" | "select" | "multiselect" | "date" | "formula";
  options?: string[];
  formula?: string;
  /** A formula's result type, worked out by the host when it is saved. */
  resultType?: string;
  /** How a formula's value shows (formula-display.tsx). */
  display?: string;
}

/** Workspace property definitions; callers reload them after saves and library changes. */
export function usePropertyDefinitions(invoke: Invoke, workspaceId: string) {
  const [definitions, setDefinitions] = useState<PropertyDefinition[]>([]);
  const reload = useCallback(() => {
    void libraryAction("library.property.list", { workspaceId }).then(setDefinitions).catch(() => setDefinitions([]));
  }, [invoke, workspaceId]);
  useEffect(reload, [reload]);
  return { definitions, reload };
}

/** The key the reader and agent use for a source: its content hash, or its id. */
export const sourceKey = (source: Source) => source.fileHash ?? source.id;

/** Formula inputs for one source: its properties plus the core bibliographic fields. */
export function formulaContext(source: Source) {
  return {
    ...source.properties,
    title: source.title ?? "",
    Title: source.title ?? "",
    year: source.year ?? null,
    Year: source.year ?? null,
    pages: source.pageCount ?? 0,
    Pages: source.pageCount ?? 0,
    authors: source.creators.map((c) => c.literal || [c.given, c.family].filter(Boolean).join(" ")).join("; "),
    journal: source.containerTitle ?? "",
  };
}

/** A formula property's value on a source, as the host computed it with the listing. */
export function formulaValue(definition: PropertyDefinition, source: Source): string {
  return formulaText(source.formulaValues?.[definition.name]);
}

export type PropertySheetState =
  | { mode: "new"; targets: Source[] }
  | { mode: "edit"; definition: PropertyDefinition; targets: Source[]; applyValue?: boolean };

/** Create or edit a typed property; optionally apply a value to the target sources. */
export function PropertySheet({
  state,
  invoke,
  workspaceId,
  definitions,
  onClose,
  onSaved,
  onCreated,
}: {
  state: PropertySheetState;
  invoke: Invoke;
  workspaceId: string;
  definitions: PropertyDefinition[];
  onClose: () => void;
  onSaved: () => void;
  /** A new property was defined under this name (pages that are not sources add it to themselves). */
  onCreated?: (name: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [agentFor, setAgentFor] = useState<string>();
  const editing = state.mode === "edit" ? state.definition : undefined;
  const single = state.targets.length === 1 ? state.targets[0] : undefined;
  const initial: PropertyDraft = {
    name: editing?.name ?? "",
    type: editing?.type ?? "text",
    value: editing && single ? String(single.properties[editing.name] ?? "") : "",
    options: editing?.options ?? [],
    formula: editing?.formula ?? "",
    display: editing?.display,
    applyValues: state.mode === "new" ? state.targets.length > 0 : !!state.applyValue,
  };
  const save = async (draft: PropertyDraft, configureAgent: boolean) => {
    setError("");
    let prepared: ReturnType<typeof preparePropertyDraft>;
    try {
      prepared = preparePropertyDraft(draft);
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      return;
    }
    const { name, value, config } = prepared;
    if (!editing && definitions.some((d) => d.name === name)) {
      setError("A property with this name already exists. Edit it instead.");
      return;
    }
    setBusy(true);
    try {
      if (editing && editing.name !== name) await libraryAction("library.property.rename", { name: editing.name, newName: name, workspaceId });
      // A choice edited in place is a rename: every source holding it gets the new text.
      if (editing?.type === "select" && draft.type === "select")
        for (const [from, to] of renamedOptions(editing.options ?? [], (config as { options?: string[] }).options ?? []))
          await libraryAction("library.property.option.rename", { name, from, to, workspaceId });
      await libraryAction("library.property.save", { name, config, workspaceId });
      if (draft.applyValues && state.targets.length) {
        // One journaled edit; a formula is worked out per source by the host.
        const edit = draft.type === "formula" ? { formulas: { [name]: draft.formula } } : { patch: { properties: { [name]: value } } };
        await libraryAction("library.source.update", { ids: state.targets.map((t) => t.id), edit, label: null, workspaceId });
      }
      onSaved();
      if (!editing) onCreated?.(name);
      if (configureAgent) setAgentFor(name);
      else onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  if (agentFor)
    return <FillSheet invoke={invoke} workspaceId={workspaceId} targets={state.targets.map(sourceKey)} propertyName={agentFor} onClose={onClose} onSaved={onSaved} />;
  return (
    <PropertyEditor
      initial={initial}
      editing={!!editing}
      busy={busy}
      error={error || undefined}
      targetCount={state.targets.length}
      targetLabel="source"
      invoke={invoke}
      workspaceId={workspaceId}
      sampleIds={state.targets.slice(0, 6).map((t) => t.id)}
      properties={single ? formulaContext(single) : {}}
      evaluate={formulaEvaluator(invoke, workspaceId, single ? { id: single.id } : { properties: {} })}
      previewTitle={single?.title}
      onClose={onClose}
      onSave={(draft, agent) => void save(draft, agent)}
    />
  );
}

/** Fill a property with AI or a rule across the given sources. */
export function AgentFillSheet({
  invoke,
  workspaceId,
  targets,
  propertyName,
  onClose,
  onSaved,
}: {
  invoke: Invoke;
  workspaceId: string;
  targets: Source[];
  propertyName?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  return <FillSheet invoke={invoke} workspaceId={workspaceId} targets={targets.map((t) => t.id)} propertyName={propertyName} onClose={onClose} onSaved={onSaved} />;
}

export function TagManagerSheet({ invoke, workspaceId, onClose, onSaved }: { invoke: Invoke; workspaceId: string; onClose: () => void; onSaved: () => void }) {
  return <TagManagerDialog invoke={invoke} workspaceId={workspaceId} onClose={onClose} onSaved={onSaved} />;
}


