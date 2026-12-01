// Extraction: each form is a database (a field is a column, an included study a row), shown
// here with the shared database page itself (table, filters, views, formula and rollup
// columns, sub-rows for arms and outcomes). The review adds a form and fills it with the
// included studies (`review.extraction.create`, `review.extraction.include`).
import { useState } from "react";
import { bridge } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { DatabasePages } from "../../../../apps/key-office/apps/key/src/renderer/plugins/databases";
import type { RecordItem } from "../../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import type { ReviewContext } from "./ReviewTab";
import { Btn, Empty, LoadError, Sheet, useLoad } from "./kit";
import { errorText, plural } from "./model";
import { openDatabase } from "./records";


/** The titles of review databases, from the library (`database.resolve`). */
export function useDatabaseTitles(cx: ReviewContext, ids: string[]) {
  return useLoad(
    () =>
      ids.length
        ? bridge()
            .action<{ id: string; title: string }[]>("database.resolve", { workspaceId: cx.workspaceId, refs: ids.map((id) => ({ kind: "database", id })) })
            .then((refs) => Object.fromEntries(refs.map((r) => [r.id, r.title])))
            .catch(() => ({}) as Record<string, string>)
        : Promise.resolve({} as Record<string, string>),
    [cx.workspaceId, ids.join(",")],
  );
}

export function ExtractionPanel(cx: ReviewContext) {
  const { spec, calls } = cx;
  const pages = useSeam<DatabasePages>("org.key.databases.page");
  const forms = spec.databases.extraction;
  const titles = useDatabaseTitles(cx, forms);
  const [chosen, setChosen] = useState<string | undefined>(forms[0]);
  const [creating, setCreating] = useState(false);
  const current = forms.includes(chosen ?? "") ? chosen! : forms[0];
  const include = () =>
    void calls
      .includeStudies(spec.id)
      .then((r) => (cx.notify(r.added ? `${plural(r.added, "study", "studies")} added to the forms` : "Every included study is in the forms"), cx.reload()))
      .catch(cx.fail);
  if (!forms.length)
    return (
      <div className="kx-review-scroll">
        <Empty icon="columns" title="No extraction form yet" action={<Btn primary onClick={() => setCreating(true)}>New form…</Btn>}>
          A form is a database: each field a column, each included study a row. Effect data for the analysis comes from its columns.
        </Empty>
        {creating && <NewFormSheet cx={cx} onClose={() => setCreating(false)} onCreated={setChosen} />}
      </div>
    );
  const record: RecordItem = { id: current, kind: "database", title: titles.value?.[current] ?? "Extraction", body: "", properties: { table: true }, revision: 0 } as RecordItem;
  return (
    <div className="kx-review-column">
      <div className="kx-review-toolbar kx-review-wrap">
        {forms.length > 1 ? (
          <select className="kx-review-select" aria-label="Form" value={current} onChange={(e) => setChosen(e.target.value)}>
            {forms.map((id) => (
              <option key={id} value={id}>
                {titles.value?.[id] ?? "Form"}
              </option>
            ))}
          </select>
        ) : (
          <strong className="kx-review-toolbar-title kx-truncate">{titles.value?.[current] ?? "Extraction form"}</strong>
        )}
        <span className="kx-review-spacer" />
        <Btn quiet icon="plus" onClick={() => setCreating(true)}>
          <span className="kx-review-hide-narrow">New form…</span>
        </Btn>
        <Btn icon="external" onClick={() => void openDatabase(cx.workspaceId, current, record.title, cx.viewId).catch(cx.fail)}>
          <span className="kx-review-hide-narrow">Open beside</span>
        </Btn>
        <Btn primary icon="download" onClick={include} title="Add a row for every included study that has none">
          Add included studies
        </Btn>
      </div>
      {titles.error ? <LoadError error={titles.error} /> : null}
      <div className="kx-review-embedded-db">
        {pages ? (
          <pages.UserDatabasePage key={current} record={record} workspaceId={cx.workspaceId} invoke={cx.invoke} on={bridge().on} visible={cx.active} focused={cx.active} viewId={cx.viewId} />
        ) : (
          <Empty icon="database" title="Databases are turned off">
            Extraction forms are databases. Turn Databases on in Settings › Plugins to fill them here.
          </Empty>
        )}
      </div>
      {creating && <NewFormSheet cx={cx} onClose={() => setCreating(false)} onCreated={setChosen} />}
    </div>
  );
}

const STARTERS: { id: string; label: string; detail: string; fields?: { id: string; label: string; kind: string; options?: string[] }[] }[] = [
  { id: "default", label: "Study characteristics and outcomes", detail: "Key’s default fields: design, country, participants, intervention, comparator and two-arm outcome counts." },
  {
    id: "binary",
    label: "Two-arm binary outcome",
    detail: "Events and totals per arm, for risk or odds ratios.",
    fields: [
      { id: "outcome", label: "Outcome", kind: "text" },
      { id: "e1", label: "Events (intervention)", kind: "number" },
      { id: "n1", label: "Total (intervention)", kind: "number" },
      { id: "e2", label: "Events (control)", kind: "number" },
      { id: "n2", label: "Total (control)", kind: "number" },
    ],
  },
  {
    id: "continuous",
    label: "Two-arm continuous outcome",
    detail: "Mean, SD and N per arm, for mean or standardised mean differences.",
    fields: [
      { id: "outcome", label: "Outcome", kind: "text" },
      { id: "m1", label: "Mean (intervention)", kind: "number" },
      { id: "sd1", label: "SD (intervention)", kind: "number" },
      { id: "n1", label: "N (intervention)", kind: "number" },
      { id: "m2", label: "Mean (control)", kind: "number" },
      { id: "sd2", label: "SD (control)", kind: "number" },
      { id: "n2", label: "N (control)", kind: "number" },
    ],
  },
  { id: "blank", label: "Blank", detail: "Only the study column; add your own fields as database columns.", fields: [] },
];

function NewFormSheet({ cx, onClose, onCreated }: { cx: ReviewContext; onClose: () => void; onCreated: (id: string) => void }) {
  const [title, setTitle] = useState("Extraction");
  const [starter, setStarter] = useState("default");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = () => {
    setBusy(true);
    cx.calls
      .createExtraction(cx.spec.id, title.trim() || "Extraction", STARTERS.find((s) => s.id === starter)?.fields)
      .then(async ({ databaseId }) => {
        await cx.calls.includeStudies(cx.spec.id).catch(() => undefined);
        onCreated(databaseId);
        cx.reload();
        onClose();
      })
      .catch((e) => (setError(errorText(e)), setBusy(false)));
  };
  return (
    <Sheet
      title="New extraction form"
      subtitle="A database with the included studies as rows."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={busy} onClick={create}>
            Create form
          </Btn>
        </>
      }
    >
      <form
        className="kx-review-form"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <label className="kx-review-field">
          <span>Name</span>
          <input className="kx-review-input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <fieldset className="kx-review-choices">
          <legend>Start from</legend>
          {STARTERS.map((s) => (
            <label key={s.id} className="kx-review-choice">
              <input type="radio" name="starter" checked={starter === s.id} onChange={() => setStarter(s.id)} />
              <span>
                <strong>{s.label}</strong>
                <small>{s.detail}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {error && <p className="kx-review-field-error">{error}</p>}
      </form>
    </Sheet>
  );
}
