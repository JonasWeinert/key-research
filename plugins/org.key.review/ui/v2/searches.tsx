// Searches: where the review's records came from (the spec's searches, PRISMA-S style) and new
// database searches run from inside the review with Database search's own query builder,
// database picker and translations, lent by org.key.literature (`org.key.literature.search`).
// A run's results go into the records database through `review.search.import`. With literature
// search off, the tab says so and offers to turn it on.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { List, ListRow, SectionHeader } from "../../../../apps/key-office/packages/design-system/src";
import type { DbConnector, DbQuery, DbSearchApi, RunPage } from "../../../../apps/key-office/apps/key/src/renderer/db-search-api";
import type { LiteratureSearch } from "../../../../apps/key-office/apps/key/src/renderer/plugins/literature";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { kernelPlugins } from "../../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { ReviewContext } from "./ReviewTab";
import { Banner, Btn, Empty, Segmented } from "./kit";
import { errorText, formatDate, plural, type ImportReport, type Search } from "./model";
import "../../../../apps/key-office/apps/key/src/renderer/db-search.css";
import "../../../../apps/key-office/apps/key/src/renderer/db-boolean.css";

const KIND_LABEL: Record<string, string> = { database: "Database", register: "Register", library: "Library", citations: "Citation searching", website: "Website", other: "Other" };
export const importText = (r: ImportReport) =>
  `${plural(r.added, "record")} added${r.duplicates ? `, ${plural(r.duplicates, "duplicate")} folded` : ""}${r.inLibrary ? `, ${r.inLibrary.toLocaleString()} already in your library` : ""}`;

export function SearchesPanel(cx: ReviewContext) {
  const db = useSeam<LiteratureSearch>("org.key.literature.search");
  const [building, setBuilding] = useState(false);
  if (building && db) return <SearchBuilder cx={cx} db={db} onDone={() => setBuilding(false)} />;
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-measure">
        {!db && <LiteratureOff />}
        <SectionHeader
          title="Searches"
          count={cx.spec.searches.length}
          actions={
            <>
              <Btn small quiet icon="upload" onClick={() => cx.open({ kind: "import" })}>
                Import…
              </Btn>
              {db && (
                <Btn small primary icon="search" onClick={() => setBuilding(true)}>
                  New search
                </Btn>
              )}
            </>
          }
        />
        {cx.spec.searches.length ? (
          <List separators>
            {cx.spec.searches.map((s) => (
              <SearchRow key={s.id} search={s} />
            ))}
          </List>
        ) : (
          <Empty icon="search" title="No searches yet" action={db ? <Btn onClick={() => setBuilding(true)}>New search</Btn> : <Btn onClick={() => cx.open({ kind: "import" })}>Import records</Btn>}>
            {db ? "Search databases from your question, or import a run, a file or library sources." : "Import a file or library sources, or turn on literature search above."}
          </Empty>
        )}
      </div>
    </div>
  );
}

function SearchRow({ search: s }: { search: Search }) {
  return (
    <ListRow
      leading={<Icon name={s.kind === "library" ? "books" : s.kind === "citations" ? "relations" : s.kind === "register" ? "list" : "database"} size={16} />}
      detail={<span className="kx-truncate">{[KIND_LABEL[s.kind] ?? s.kind, s.connector, s.query, formatDate(s.at)].filter(Boolean).join(" · ")}</span>}
      trailing={
        <span className="kx-review-num kx-review-muted" title={`${s.found.toLocaleString()} found, ${s.added.toLocaleString()} added after de-duplication`}>
          {s.added.toLocaleString()} / {s.found.toLocaleString()}
        </span>
      }
    >
      <span className="kx-truncate">{s.label}</span>
    </ListRow>
  );
}

/** Literature search is off: why the builder is missing, and the switch. */
export function LiteratureOff() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Banner
      tone="info"
      action={
        <Btn
          small
          disabled={busy}
          onClick={() => {
            setBusy(true);
            kernelPlugins
              .setEnabled({ pluginId: "org.key.literature", enabled: true })
              .catch((e) => setError(errorText(e)))
              .finally(() => setBusy(false));
          }}
        >
          Turn on literature search
        </Btn>
      }
    >
      Database searches run through Literature search, which is turned off. Turn it on to search PubMed, OpenAlex, Europe PMC and other databases from this review, with the strategy recorded for PRISMA-S.{error ? ` ${error}` : ""}
    </Banner>
  );
}

const queryFromProtocol = (db: LiteratureSearch, pico: Record<string, string>): DbQuery => {
  const { addConcept, addTerms, emptyQuery, makeTerm, splitTerms } = db.query;
  let q = emptyQuery();
  let first = true;
  for (const key of ["population", "intervention", "comparator", "outcomes"]) {
    const text = pico[key]?.trim();
    if (!text) continue;
    const terms = splitTerms(text.replace(/\b(and|or)\b/gi, ",")).map((t) => makeTerm(t));
    if (!terms.length) continue;
    const head = q.expr.items[0];
    q = first && head?.type === "group" ? addTerms(q, head.id, terms) : addConcept(q, terms);
    first = false;
  }
  return q;
};

/** The builder (Database search's components) and "Search and import". */
function SearchBuilder({ cx, db, onDone }: { cx: ReviewContext; db: LiteratureSearch; onDone: () => void }) {
  const { invoke, workspaceId, calls, spec } = cx;
  const { DatabasePicker, DatabaseStrip, QueryBuilder, QueryText, TranslationsPanel, dbSearchApi, readDefaultDatabases, useQueryPreview } = db;
  const { cleanQuery, describeQuery, isEmptyQuery, topParts } = db.query;
  const [api, setApi] = useState<DbSearchApi>();
  const [connectors, setConnectors] = useState<DbConnector[]>([]);
  const [query, setQuery] = useState<DbQuery>(() => queryFromProtocol(db, spec.protocol.pico));
  const [chosenIds, setChosenIds] = useState<string[]>(() => readDefaultDatabases(workspaceId));
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"blocks" | "text">("blocks");
  const [picking, setPicking] = useState(false);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void dbSearchApi(invoke, workspaceId).then(async (a) => {
      if (!live) return;
      setApi(a);
      const list = await a.connectors().catch(() => []);
      if (live) {
        setConnectors(list);
        setChosenIds((ids) => ids.filter((id) => list.some((c) => c.id === id)));
      }
    });
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, dbSearchApi]);
  const chosen = useMemo(() => chosenIds.map((id) => connectors.find((c) => c.id === id)).filter((c): c is DbConnector => !!c), [chosenIds, connectors]);
  const preview = useQueryPreview(api, query, chosenIds, overrides);
  const countsFrom = chosen.find((c) => preview.estimates[c.id]?.perConcept?.length);
  const conceptCounts = useMemo(() => {
    const per = countsFrom ? preview.estimates[countsFrom.id]?.perConcept : undefined;
    return per ? topParts(query).map((_, i) => per[i] ?? null) : undefined;
  }, [countsFrom, preview.estimates, query, topParts]);
  const empty = isEmptyQuery(query);
  const runnable = !empty && chosen.some((c) => !c.manual && !(c.needsKey && !c.hasKey));
  const label = name.trim() || describeQuery(query).replace(/^Find works about /, "").replace(/\.$/, "").slice(0, 60);
  const started = useRef(false);
  const save = () => calls.saveSearch(spec.id, { name: label, label, query: cleanQuery(query), connectors: chosenIds, overrides }, cx.actor.id);
  const run = useCallback(async () => {
    if (!api || started.current) return;
    started.current = true;
    setError("");
    try {
      void save().catch(() => {});
      setStatus("Starting…");
      const { runId } = await api.start({ query: cleanQuery(query), connectors: chosenIds, overrides, label });
      let page: RunPage | undefined;
      for (;;) {
        page = await api.results(runId, { dedupe: false, offset: 0, limit: 1 });
        const done = page.progress.filter((p) => !["running", "waiting", "queued"].includes(p.state)).length;
        setStatus(`Searching ${done} of ${page.progress.length} databases · ${page.fetched.toLocaleString()} found`);
        if (page.state !== "running") break;
        await new Promise((r) => setTimeout(r, 800));
      }
      if (page.state === "failed") throw Error("The search failed. Database search shows each database’s error.");
      setStatus("Importing…");
      const report = await calls.importRun(spec.id, runId, label);
      cx.notify(importText(report));
      cx.reload();
      onDone();
    } catch (e) {
      setError(errorText(e));
      setStatus(undefined);
    } finally {
      started.current = false;
    }
  }, [api, query, chosenIds, overrides, label, calls, spec.id, cx, onDone, cleanQuery]);
  return (
    <div className="kx-review-scroll">
      <div className="kx-review-builder kx-db-page">
        <div className="kx-review-toolbar">
          <Btn quiet icon="chevronLeft" onClick={onDone}>
            Searches
          </Btn>
          <span className="kx-review-muted kx-truncate">Starts from your PICO. Results are imported into this review with the strategy and each database’s count.</span>
        </div>
        <div className="kx-db-build">
          <div className="kx-db-build-main">
            <DatabaseStrip connectors={connectors} selected={chosenIds} onOpen={() => setPicking(true)} onRemove={(id) => setChosenIds((ids) => ids.filter((c) => c !== id))} />
            <div className="kx-review-toolbar">
              <SectionHeader title="Search" />
              <span className="kx-review-spacer" />
              <Segmented label="Edit the search as" size="small" value={mode} onChange={setMode} options={[{ id: "blocks", label: "Blocks" }, { id: "text", label: "Text" }]} />
            </div>
            {mode === "text" && <QueryText api={api} query={query} onChange={setQuery} />}
            <QueryBuilder query={query} onChange={setQuery} connectors={chosen} conceptCounts={conceptCounts} countsFrom={countsFrom?.name} />
            <p className="kx-db-sentence" aria-live="polite">
              {describeQuery(query)}
            </p>
            <div className="kx-review-toolbar kx-review-wrap">
              <input className="kx-review-input" aria-label="Name of this search" placeholder="Name this search" value={name} onChange={(e) => setName(e.target.value)} />
              <Btn disabled={empty} icon="bookmark" onClick={() => void save().then(() => (cx.notify("Search saved with the review"), cx.reload(), onDone()), (e) => setError(errorText(e)))}>
                Save
              </Btn>
              <span className="kx-review-spacer" />
              {status ? (
                <span className="kx-review-muted" role="status">
                  {status}
                </span>
              ) : (
                <Btn primary icon="search" disabled={!runnable} onClick={() => void run()} title={!chosenIds.length ? "Choose databases first" : empty ? "Add a term first" : undefined}>
                  Search and import
                </Btn>
              )}
            </div>
            {error && <Banner>{error}</Banner>}
          </div>
          <TranslationsPanel
            connectors={chosen}
            query={query}
            preview={preview}
            overrides={overrides}
            onOverride={(id, native) =>
              setOverrides((o) => {
                const next = { ...o };
                if (native === undefined) delete next[id];
                else next[id] = native;
                return next;
              })
            }
            allowed={allowed}
            onAllow={(id, on) => setAllowed((a) => (on ? [...a.filter((x) => x !== id), id] : a.filter((x) => x !== id)))}
            onLeaveOut={(id) => setChosenIds((ids) => ids.filter((c) => c !== id))}
          />
        </div>
        {picking && <DatabasePicker workspaceId={workspaceId} connectors={connectors} selected={chosenIds} onChange={setChosenIds} onClose={() => setPicking(false)} />}
      </div>
    </div>
  );
}
