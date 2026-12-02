// Adding library items as rows. Several picked items are added as they are. One item that
// belongs to a wider set asks first: only this one, all of its kind, or a subset narrowed
// with the library's filters (the search field's filter tokens, pre-filled from the item:
// same journal, author, tag, collection, type or year), and whether to keep adding new
// items that match (an auto-add rule, `database.addMatching` with `keepAdding`).
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Button } from "@key/design-system";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import { databaseCommands, type DatabaseAddChoice, type DatabaseAddChoices, type DatabaseFilterToken, type DatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import SearchField, { storeFilters, type SearchFilter } from "../../../apps/key-office/apps/key/src/renderer/search-field";
import "../../../apps/key-office/apps/key/src/renderer/reference-library.css";
import "./db-add-sheet.css";

const ADDABLE = ["source", "note", "canvas", "person", "venue", "topic", "tag", "collection", "file"];
const PICKABLE = [...ADDABLE, "record"];

/** The label a saved rule gets: what it adds. */
export function ruleLabel(choice: Pick<DatabaseAddChoice, "label" | "filters">, kindLabel: string, custom: DatabaseFilterToken[]) {
  const filters = custom.length ? custom : choice.filters;
  if (!filters.length) return `New ${kindLabel}`;
  return `New ${kindLabel}: ${filters.map(f => [f.scope, f.label].filter(Boolean).join(" ")).join(", ")}`;
}

export function DatabaseBoundSheet({ invoke, workspaceId, databaseId, onSave, onAdded, onClose }: {
  invoke: Invoke; workspaceId: string;
  /** With a database, one item offers adding all or a filtered set of its kind. */
  databaseId?: string;
  onSave: (subjects: DatabaseRef[]) => Promise<void>;
  /** After a bulk add: how many rows were added. */
  onAdded?: (added: number) => void;
  onClose: () => void;
}) {
  const [one, setOne] = useState<{ ref: DatabaseRef; title: string }>();
  const addAsTheyAre = (subjects: DatabaseRef[]) => {
    onClose();
    if (subjects.length) void onSave(subjects).catch(() => toast("Could not add these items. Try again."));
  };
  const commit = useRef<(() => void) | null>(null);
  return <GlobalDrawer presentation="sheet" label="Add from library" onClose={onClose}>
    {!one ? <div className="key-property-editor key-db-add-sheet" data-modal-view="pick">
      <SheetHeader title="Add from library" subtitle="Choose items to add as rows. Pick one to add everything like it." onClose={onClose} />
      <div className="key-property-body">
        <DatabaseRelationEditor column={{ id: "subject", name: "library", type: "relation", config: { kinds: PICKABLE } }} value={[]} invoke={invoke} workspaceId={workspaceId} allowAnchors={false} commitOnTab={false} footer={false} commitRef={commit}
          onMove={() => {}} onCancel={onClose} onSave={subjects => {
            if (databaseId && subjects.length === 1 && ADDABLE.includes(subjects[0].kind)) {
              void databaseCommands(workspaceId).resolve([subjects[0]]).then(([end]) => setOne({ ref: subjects[0], title: end?.title || "this item" })).catch(() => setOne({ ref: subjects[0], title: "this item" }));
              return;
            }
            addAsTheyAre(subjects);
          }} />
      </div>
      <SheetFooter leading={<span className="key-link-picker-hints" aria-hidden><span><kbd>↑</kbd><kbd>↓</kbd> Move</span><span><kbd>↩</kbd> Add or remove</span><span><kbd>⌘</kbd><kbd>↩</kbd> Add</span></span>}>
        <Button type="button" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="primary" onClick={() => commit.current?.()}>Add</Button>
      </SheetFooter>
    </div> : <AddChoices invoke={invoke} workspaceId={workspaceId} databaseId={databaseId!} item={one.ref} title={one.title} onBack={() => setOne(undefined)} onClose={onClose}
      onOnly={() => addAsTheyAre([one.ref])} onAdded={added => { onClose(); onAdded?.(added); }} />}
  </GlobalDrawer>;
}

function AddChoices({ invoke, workspaceId, databaseId, item, title, onBack, onClose, onOnly, onAdded }: {
  invoke: Invoke; workspaceId: string; databaseId: string; item: DatabaseRef; title: string;
  onBack: () => void; onClose: () => void; onOnly: () => void; onAdded: (added: number) => void;
}) {
  const commands = useMemo(() => databaseCommands(workspaceId), [workspaceId]);
  const [choices, setChoices] = useState<DatabaseAddChoices>();
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState("only");
  const [custom, setCustom] = useState<SearchFilter[]>([]);
  const [text, setText] = useState("");
  const [customCount, setCustomCount] = useState<number>();
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const filterInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let active = true;
    commands.addChoices(databaseId, item).then(found => { if (active) setChoices(found); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [commands, databaseId, item.kind, item.id]);
  // The custom filter's count, from the library's own list.
  useEffect(() => {
    if (picked !== "custom") return;
    let active = true;
    setCustomCount(undefined);
    const timer = setTimeout(() => {
      libraryAction("library.source.list", { workspaceId, filters: storeFilters(custom), limit: 1, offset: 0 } as never)
        .then(page => { if (active) setCustomCount((page as { total: number }).total); }).catch(() => {});
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [picked, JSON.stringify(custom), workspaceId]);
  const all = choices ? [choices.all, ...choices.subsets] : [];
  const current = all.find(choice => `${choice.id}:${all.indexOf(choice)}` === picked);
  const kindLabel = choices?.kindLabel ?? "items";
  const sources = choices?.kind === "source";
  const count = picked === "only" ? 1 : picked === "custom" ? customCount : current?.count;
  const pickCustom = (from?: DatabaseAddChoice) => { setCustom((from?.filters ?? custom) as SearchFilter[]); setPicked("custom"); };
  const add = async () => {
    if (busy) return;
    if (picked === "only") {
      if (choices?.present) { toast("This item is already in the database."); return; }
      return onOnly();
    }
    const filters = picked === "custom" ? custom as DatabaseFilterToken[] : current?.filters ?? [];
    setBusy(true);
    try {
      const result = await commands.addMatching(databaseId, choices!.kind, filters.map(f => ({ ...f, op: f.op ?? "is" })), keep ? ruleLabel(current ?? choices!.all, kindLabel, picked === "custom" ? filters : []) : undefined);
      toast(`${result.added.length ? `Added ${result.added.length} ${result.added.length === 1 ? "row" : "rows"}` : "Everything that matches is already here"}${result.rule ? ". New matches will be added too." : "."}`);
      onAdded(result.added.length);
    } catch { toast("Could not add these items. Try again."); }
    finally { setBusy(false); }
  };
  const option = (id: string, label: string, detail: string | undefined, extra?: React.ReactNode) => (
    <label key={id} className="key-db-add-choice" data-picked={picked === id || undefined}>
      <input type="radio" name="key-db-add" value={id} checked={picked === id} onChange={() => { if (id === "custom" && !custom.length && choices?.subsets[0]) setCustom(choices.subsets[0].filters as SearchFilter[]); setPicked(id); }} />
      <span className="key-db-add-choice-label">{label}</span>
      {detail && <span className="key-db-add-choice-count">{detail}</span>}
      {extra}
    </label>
  );
  return <form className="key-property-editor key-db-add-sheet key-db-add-choices" data-modal-view="choices" data-refine={sources || undefined} onSubmit={event => { event.preventDefault(); void add(); }} onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void add(); } }}>
    <SheetHeader title={<>Add “{title}”</>} subtitle={`It is one of ${choices ? `${choices.all.count.toLocaleString()} ${kindLabel}` : `your ${kindLabel}`} in this workspace.`} onClose={onClose}>
      <button type="button" className="key-db-add-back" aria-label="Back to search" onClick={onBack}><Icon name="chevronLeft" size={14} /></button>
    </SheetHeader>
    <div className="key-property-body">
    {failed && <p className="key-db-add-note">The other ways to add are not available right now.</p>}
    <fieldset disabled={busy}>
      <legend>What to add</legend>
      {option("only", "Only this one", choices?.present ? "Already added" : "1 row")}
      {choices && option(`all:0`, choices.all.label, `${choices.all.count.toLocaleString()}`)}
      {choices?.subsets.map((choice, index) => option(`${choice.id}:${index + 1}`, choice.label, choice.count.toLocaleString(),
        sources ? <button type="button" className="key-db-add-refine" onClick={event => { event.preventDefault(); pickCustom(choice); }}>Refine…</button> : undefined))}
      {sources && option("custom", "Choose with filters…", picked === "custom" ? customCount?.toLocaleString() ?? "…" : undefined)}
      {picked === "custom" && <div className="key-db-add-filter">
        <SearchField invoke={invoke} workspaceId={workspaceId} view={{}} text={text} onText={setText} filters={custom} onFilters={setCustom}
          inputRef={filterInput} onSubmit={() => {}} onArrowIntoResults={() => {}} label="Filter sources" placeholder="Add filters: author, journal, tag, year…" />
      </div>}
    </fieldset>
    <label className="key-db-add-keep" data-disabled={picked === "only" || undefined}>
      <input type="checkbox" checked={keep && picked !== "only"} disabled={picked === "only" || busy} onChange={event => setKeep(event.target.checked)} />
      <span><strong>Keep adding new {kindLabel} that match</strong><br />Listed in the database’s auto-add rules, where you can remove it.</span>
    </label>
    </div>
    <SheetFooter>
      <Button type="button" onClick={onBack} disabled={busy}>Back</Button>
      <Button type="submit" variant="primary" disabled={busy || (picked === "custom" && !custom.length)}>
        {busy ? "Adding…" : count === undefined ? "Add" : `Add ${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`}
      </Button>
    </SheetFooter>
  </form>;
}

/** The database's auto-add rules, each removable. */
export function DatabaseAutoAddSheet({ workspaceId, databaseId, onClose }: { workspaceId: string; databaseId: string; onClose: () => void }) {
  const commands = useMemo(() => databaseCommands(workspaceId), [workspaceId]);
  const [rules, setRules] = useState<Awaited<ReturnType<typeof commands.autoAddRules>>>();
  const load = () => commands.autoAddRules(databaseId).then(setRules).catch(() => toast("Could not read the auto-add rules. Try again."));
  useEffect(() => { void load(); }, [databaseId]);
  return <GlobalDrawer presentation="sheet" label="Auto-add rules" onClose={onClose}>
    <div className="key-property-editor key-db-add-sheet key-db-rules">
      <SheetHeader title="Auto-add rules" subtitle="New library items that match a rule are added to this database once." onClose={onClose} />
      <div className="key-property-body">
      {rules && !rules.length && <p className="key-db-add-note">No rules yet. When you add an item from the library, choose “Keep adding new items that match”.</p>}
      {!!rules?.length && <ul aria-label="Rules">
        {rules.map(rule => <li key={rule.id}>
          <Icon name="sync" size={14} />
          <span className="key-db-rule-label">{rule.label}</span>
          <span className="key-db-rule-date">Since {new Date(rule.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
          <button type="button" aria-label={`Remove ${rule.label}`} onClick={() => void commands.removeAutoAdd(databaseId, rule.id).then(load).catch(() => toast("Could not remove the rule. Try again."))}>Remove</button>
        </li>)}
      </ul>}
      </div>
      <SheetFooter><Button type="button" variant="primary" onClick={onClose}>Done</Button></SheetFooter>
    </div>
  </GlobalDrawer>;
}
