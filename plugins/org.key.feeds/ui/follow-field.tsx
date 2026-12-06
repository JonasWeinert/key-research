// Following: one field for anything (docs/design/inbox-options/README.md). Typing searches every
// kind at once (`feeds.suggest`, the library's collections and works): Person, Journal, Topic,
// Words (a search alert), Citations (of a work or a collection you have) and Feed (a pasted
// address, an arXiv listing). Chips choose which kind to follow it as and Tab cycles them; people
// come first when the input looks like a name. Every result has a preview (`feeds.preview`): an
// estimated rate, the last 12 weeks, last week's count and how many fit the library, and three
// sample works. Tuning updates the estimate; how often it checks is suggested from the volume. A
// busy search or topic offers ways to narrow it, worked out by the kernel from its latest works.
// With the field empty it suggests follows from the library (`feeds.fromLibrary`), which is also
// the Inbox's day-one empty state (`inline`).
import { useEffect, useMemo, useRef, useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { FEED_KIND_ICON, INTERVALS, feedsChanged, intervalLabel, type FeedKind, type FeedWork, type Subscription } from "./feeds-ui";
import { feedsAction, workspaceCollections } from "./actions";
import "./follows.css";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

export interface FollowFieldProps {
  workspaceId: string;
  /** A follow was made: show it (it opens with last week's items). */
  onFollowed?: (subscription: Subscription) => void;
  onClose: () => void;
  /** Drawn in place (the Inbox's day-one empty state) instead of as a sheet. */
  inline?: boolean;
}

type As = "person" | "journal" | "topic" | "words" | "citations" | "feed";
type Chip = "any" | As;
const CHIPS: [Chip, string][] = [
  ["any", "Anything"],
  ["person", "Person"],
  ["journal", "Journal"],
  ["topic", "Topic"],
  ["words", "Words"],
  ["citations", "Citations"],
  ["feed", "Feed"],
];
const AS_LABEL: Record<As, string> = { person: "Person", journal: "Journal", topic: "Topic", words: "Search alert", citations: "Citation alert", feed: "Feed" };
const AS_OF_KIND: Record<FeedKind, As> = { author: "person", venue: "journal", topic: "topic", openalex: "words", pubmed: "words", citing: "citations", related: "citations", rss: "feed" };

interface Candidate {
  key: string;
  as: As;
  kind: FeedKind;
  title: string;
  sub: string;
  config: Record<string, unknown>;
  following: boolean;
}
interface Options {
  position: "any" | "first" | "last";
  articlesOnly: boolean;
  fields: "title" | "abstract" | "fulltext";
  onlyFits: boolean;
  /** Words added to a search's words. */
  narrow: string[];
  /** A topic narrowed to one within it, or to its works with some words (the kernel's suggestion). */
  narrowTo?: Narrow | null;
}
const NO_OPTIONS: Options = { position: "any", articlesOnly: false, fields: "abstract", onlyFits: false, narrow: [] };

/** A way to narrow a busy follow (`feeds.preview` `narrow`, from what recurs in its latest works):
 *  words to add to a search (`query`), or the config a topic narrows to. */
interface Narrow {
  label: string;
  query?: string;
  config?: Record<string, unknown>;
}

/** What `feeds.suggest` and `feeds.fromLibrary` answer for one thing to follow. */
interface Suggestion {
  kind: FeedKind;
  title: string;
  config: Record<string, unknown>;
  following: boolean;
  publisher?: string;
  worksCount?: number;
  inLibrary?: number;
  count?: number;
  affiliation?: string;
  field?: string;
  level?: string;
  name?: string;
  code?: string;
}
interface Suggestions {
  query: string;
  address?: boolean;
  journals?: Suggestion[];
  people?: Suggestion[];
  topics?: Suggestion[];
  arxiv?: Suggestion[];
  searches?: Suggestion[];
  error?: string | null;
}
/** `feeds.preview`; `weeks` and `fitShare` come from the kernel when it has them. */
interface Preview {
  title?: string | null;
  config: Record<string, unknown>;
  items: FeedWork[];
  perWeek?: number | null;
  perYear?: number | null;
  weeks?: number[] | null;
  fitShare?: number | null;
  /** Ways to narrow a busy search or topic; empty when it is not busy. */
  narrow?: Narrow[] | null;
  following: boolean;
}

const errorText = (e: unknown) => String(e).replace(/^Error: /, "").replace(/^Error invoking remote method '[^']+': /, "").replace(/^Error: /, "");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const looksLikeName = (q: string) => /^[\p{L}'.\- ]+$/u.test(q) && q.split(/\s+/).length <= 3 && /^\p{Lu}/u.test(q);

function subOf(s: Suggestion, fromLibrary: boolean): string {
  const lib = s.inLibrary ?? (fromLibrary ? s.count : undefined);
  const inLib = lib ? `${plural(lib, "of your sources", "of your sources")}` : "";
  const works = s.worksCount != null ? plural(s.worksCount, "work") : "";
  switch (s.kind) {
    case "venue":
      return [s.publisher, inLib || works].filter(Boolean).join(" · ") || "Journal";
    case "author":
      return [s.affiliation, works, inLib].filter(Boolean).join(" · ") || "Person";
    case "topic":
      return [s.field ?? s.level, "new works on it, any journal", inLib].filter(Boolean).join(" · ");
    case "openalex":
      return "Search alert · these words, from OpenAlex";
    case "pubmed":
      return "PubMed search · medicine and life sciences";
    case "rss":
      return s.code ? `arXiv listing ${s.code}` : "A feed found at this address";
    case "citing":
      return "Citation alert";
    case "related":
      return "Related works";
  }
}

function candidateOf(s: Suggestion, fromLibrary = false): Candidate {
  const title = s.kind === "rss" && s.name ? `arXiv ${s.code}: ${s.name}` : s.kind === "openalex" ? `“${s.title}”` : s.title;
  return { key: `${s.kind}:${JSON.stringify(s.config)}`, as: AS_OF_KIND[s.kind], kind: s.kind, title, sub: subOf(s, fromLibrary), config: s.config, following: s.following };
}

/** The config a candidate is followed and previewed with, given its tuning. */
function configOf(c: Candidate, o: Options): Record<string, unknown> {
  const config: Record<string, unknown> = { ...c.config, ...(c.kind === "topic" && o.narrowTo?.config ? o.narrowTo.config : {}) };
  if ((c.kind === "openalex" || c.kind === "pubmed") && o.narrow.length) config.query = [String(c.config.query ?? ""), ...o.narrow].join(" ").trim();
  if (c.kind === "openalex") config.fields = o.fields;
  if (c.kind === "author" && o.position !== "any") config.position = o.position;
  if (c.kind === "venue" && o.articlesOnly) config.articlesOnly = true;
  if (c.as !== "citations" && o.onlyFits) config.onlyFits = true;
  return config;
}
function titleOf(c: Candidate, o: Options) {
  const to = c.kind === "topic" ? o.narrowTo : null;
  // A topic within the one typed is followed by its own name; a topic with words, by both.
  if (to?.config && !("query" in to.config)) return to.label;
  const extra = [...(to ? [to.label] : []), ...o.narrow];
  return (extra.length ? `${c.title} + ${extra.join(" + ")}` : c.title).replace(/^“(.*)”$/, "$1");
}

/** "≈ 4 a week": a rate from a preview. */
function rateText(perWeek?: number | null, perYear?: number | null) {
  if (perWeek == null) return perYear ? `≈ ${perYear} a year` : "";
  if (perWeek >= 1) return `≈ ${Math.round(perWeek)} a week`;
  const month = (perWeek * 52) / 12;
  if (month >= 1) return `≈ ${Math.round(month)} a month`;
  const year = perYear ?? Math.round(perWeek * 52);
  return year ? `≈ ${year} a year` : "Nothing in the last year";
}
/** How often to check, from the volume. */
function suggestedInterval(kind: FeedKind, perWeek?: number | null) {
  const week = perWeek ?? 0;
  if (kind === "rss") return week >= 50 ? 180 : week >= 3 ? 720 : 1440;
  return week >= 50 ? 720 : week >= 1 ? 1440 : 10080;
}

export function FollowField(props: FollowFieldProps) {
  const body = <FollowFieldBody {...props} />;
  if (props.inline) return body;
  return (
    <GlobalDrawer onClose={props.onClose} presentation="sheet" label="Follow something">
      <div className="key-property-editor kx-followfield-sheet" data-modal-view="follow">
        {body}
      </div>
    </GlobalDrawer>
  );
}

function FollowFieldBody({ workspaceId, onFollowed, onClose, inline }: FollowFieldProps) {
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<Chip>("any");
  const [found, setFound] = useState<Suggestions>();
  const [works, setWorks] = useState<{ id: string; title: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [library, setLibrary] = useState<Candidate[]>();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [sel, setSel] = useState(0);
  const [options, setOptions] = useState<Record<string, Options>>({});
  const [previews, setPreviews] = useState<Record<string, Preview | { error: string }>>({});
  const [every, setEvery] = useState<Record<string, number>>({});
  const [dest, setDest] = useState("");
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void feedsAction("feeds.fromLibrary", { workspaceId })
      .then((l) => setLibrary((l as Suggestion[]).map((s) => candidateOf(s, true))))
      .catch(() => setLibrary([]));
    void workspaceCollections(workspaceId)
      .then(setCollections)
      .catch(() => {});
    box.current?.focus();
  }, [workspaceId]);

  const q = query.trim();
  useEffect(() => {
    setSel(0);
    if (q.length < 2) {
      setFound(undefined);
      setWorks([]);
      setSearching(false);
      return;
    }
    const at = ++asked.current;
    setSearching(true);
    const timer = setTimeout(() => {
      void feedsAction("feeds.suggest", { workspaceId, query: q })
        .then((answer) => at === asked.current && setFound(answer as Suggestions))
        .catch((e) => at === asked.current && setFound({ query: q, error: errorText(e) }))
        .finally(() => at === asked.current && setSearching(false));
      void libraryAction("library.find", { workspaceId, text: q, phase: "titles", titlesOnly: true, kinds: ["source"], limit: 3 } as never)
        .then((f) => at === asked.current && setWorks((f.titles ?? []).map((t) => ({ id: t.id, title: t.title }))))
        .catch(() => at === asked.current && setWorks([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [workspaceId, q]);

  // Every candidate for what was typed, in the order shown under "Anything".
  const all = useMemo<Candidate[]>(() => {
    if (q.length < 2) {
      const lib = library ?? [];
      const whole: Candidate = { key: "citing:library", as: "citations", kind: "citing", title: "Citing your library", sub: "Citation alert · new works that cite any of your sources", config: {}, following: false };
      return [...lib, whole];
    }
    if (found?.address) return [{ key: `rss:${q}`, as: "feed", kind: "rss", title: q.replace(/^https?:\/\//, ""), sub: "A feed found at this address", config: { url: q }, following: false }];
    const map = (xs?: Suggestion[]) => (xs ?? []).map((s) => candidateOf(s));
    const people = map(found?.people);
    const citations: Candidate[] = [
      ...works.map((w) => ({ key: `citing:source:${w.id}`, as: "citations" as const, kind: "citing" as const, title: `Citing ${w.title}`, sub: "Citation alert · a work in your library", config: { sourceId: w.id }, following: false })),
      ...collections
        .filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))
        .slice(0, 3)
        .map((c) => ({ key: `citing:collection:${c.id}`, as: "citations" as const, kind: "citing" as const, title: `Citing sources in ${c.name}`, sub: "Citation alert · a collection of yours", config: { collectionId: c.id }, following: false })),
    ];
    const rest = [...map(found?.journals), ...map(found?.topics), ...map(found?.searches), ...citations, ...map(found?.arxiv)];
    return looksLikeName(q) ? [...people, ...rest] : [...rest, ...people];
  }, [q, found, works, collections, library]);
  const counts = useMemo(() => {
    const c: Partial<Record<Chip, number>> = { any: all.length };
    for (const x of all) c[x.as] = (c[x.as] ?? 0) + 1;
    return c;
  }, [all]);
  const rows = chip === "any" || q.length < 2 ? all : all.filter((x) => x.as === chip);
  const index = Math.max(0, Math.min(sel, rows.length - 1));
  const cur = rows[index] as Candidate | undefined;
  const opts = (cur && options[cur.key]) || NO_OPTIONS;
  const config = cur ? configOf(cur, opts) : null;
  const previewKey = cur ? `${cur.kind}:${JSON.stringify(config)}` : "";
  const preview = previews[previewKey];

  // The selected candidate's preview, after a pause (each is fetched once).
  useEffect(() => {
    if (!cur || !config || previews[previewKey]) return;
    const timer = setTimeout(() => {
      void feedsAction("feeds.preview", { workspaceId, kind: cur.kind, config })
        .then((p) => setPreviews((m) => ({ ...m, [previewKey]: p as Preview })))
        .catch((e) => setPreviews((m) => ({ ...m, [previewKey]: { error: errorText(e) } })));
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, previewKey]);

  const setOpt = (patch: Partial<Options>) => cur && setOptions((m) => ({ ...m, [cur.key]: { ...opts, ...patch } }));
  const ok = preview && !("error" in preview) ? preview : undefined;
  const interval = cur ? (every[cur.key] ?? suggestedInterval(cur.kind, ok?.perWeek)) : 1440;
  const following = !!cur && (cur.following || !!ok?.following);

  const follow = () => {
    if (!cur || !config || following || busy) return;
    setBusy(true);
    const title = cur.kind === "rss" && ok?.title ? ok.title : titleOf(cur, opts);
    const finalConfig = { ...(ok?.config ?? config), ...config, ...(cur.kind === "rss" && ok?.config.url ? { url: ok.config.url } : {}), ...(dest ? { autoCollection: dest } : {}) };
    void feedsAction("feeds.subscribe", { workspaceId, kind: cur.kind, title, config: finalConfig, intervalMinutes: interval })
      .then((out) => {
        feedsChanged();
        const what = out.subscription.title;
        if (out.error) toast(`Following ${what}. ${out.error}`);
        else if (out.existed) toast(`Already following ${what}`);
        else toast(out.added ? `Following ${what} · ${plural(out.added, "item")} from the last week to start` : `Following ${what}`);
        onFollowed?.(out.subscription);
        if (!inline) onClose();
      })
      .catch((e) => toast(errorText(e)))
      .finally(() => setBusy(false));
  };
  const importOpml = async () => {
    const path = await shellUi.choosePath({ mode: "open", title: "Import feeds from OPML", extensions: ["opml", "xml"] });
    if (!path) return;
    try {
      const out = await feedsAction("feeds.opml.import", { workspaceId, path });
      feedsChanged();
      toast(`Imported ${plural(out.added, "feed")}${out.existing ? `; ${out.existing} already followed` : ""}`);
    } catch (e) {
      toast(errorText(e));
    }
  };
  const cycle = (back: boolean) => {
    const live = CHIPS.map(([k]) => k).filter((k) => k === "any" || counts[k]);
    const at = live.indexOf(chip);
    setChip(live[(at + (back ? live.length - 1 : 1)) % live.length]);
    setSel(0);
  };

  return (
    <div className="kx-followfield" data-inline={inline || undefined}>
      <div className="kx-followfield-left">
        <label className="kx-followfield-input">
          <Icon name="search" size={14} />
          <input
            ref={box}
            value={query}
            placeholder="Follow a person, journal, topic, words…"
            aria-label="Follow a person, journal, topic, words, citations or a feed address"
            aria-controls="kx-followfield-results"
            aria-activedescendant={cur ? `kx-ff-${index}` : undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              setChip("any");
            }}
            onKeyDown={(e) => {
              if (e.key === "Tab" && q.length >= 2) cycle(e.shiftKey);
              else if (e.key === "ArrowDown") setSel(Math.min(index + 1, rows.length - 1));
              else if (e.key === "ArrowUp") setSel(Math.max(index - 1, 0));
              else if (e.key === "Enter") follow();
              else if (e.key === "Escape") {
                if (query) setQuery("");
                else onClose();
              } else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
          {searching && <Waiting kind="search" size={12} className="kx-search-spinner" aria-label="Searching" />}
        </label>
        {q.length >= 2 && (
          <div className="kx-followfield-chips" role="radiogroup" aria-label="Follow it as">
            {CHIPS.filter(([k]) => k !== "feed" || counts.feed).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={chip === k} className="kx-followfield-chip" disabled={k !== "any" && !counts[k]} onClick={() => (setChip(k), setSel(0), box.current?.focus())}>
                {label}
                {k !== "any" && (counts[k] ?? 0) > 1 && <small>{counts[k]}</small>}
              </button>
            ))}
          </div>
        )}
        <div className="kx-followfield-results" id="kx-followfield-results" role="listbox" aria-label="Things to follow">
          {q.length < 2 && <h4>Suggested from your library</h4>}
          {found?.error && <p className="kx-inline-error">{found.error}</p>}
          {rows.map((r, i) => {
            const p = previews[`${r.kind}:${JSON.stringify(configOf(r, options[r.key] ?? NO_OPTIONS))}`];
            const rate = p && !("error" in p) ? rateText(p.perWeek, p.perYear).replace("≈ ", "~") : "";
            return (
              <div key={r.key} id={`kx-ff-${i}`} role="option" aria-selected={i === index} className="kx-followfield-result" onMouseDown={(e) => e.preventDefault()} onClick={() => setSel(i)} onDoubleClick={follow}>
                <span className="kx-followfield-tile" aria-hidden="true">
                  <Icon name={FEED_KIND_ICON[r.kind]} size={14} />
                </span>
                <span className="kx-followfield-text">
                  <b>{r.title}</b>
                  <small>{r.sub}</small>
                </span>
                <span className="kx-followfield-rate">{r.following ? "Following" : rate}</span>
              </div>
            );
          })}
          {q.length >= 2 && !searching && found && !rows.length && <p className="kx-followfield-none">{chip === "any" ? "Nothing to follow for this. Try other words, or paste a feed address." : `No ${CHIPS.find(([k]) => k === chip)![1].toLowerCase()} matches. Try Anything.`}</p>}
          {q.length < 2 && library && !library.length && <p className="kx-followfield-none">Add sources to your library and Key suggests journals, people and topics from them.</p>}
        </div>
        <footer className="kx-followfield-foot">
          <button type="button" onClick={() => void importOpml()}>
            <Icon name="import" size={12} /> Import from another reader (OPML)
          </button>
        </footer>
      </div>
      <div className="kx-followfield-right" aria-live="polite">
        {!inline && (
          <button type="button" className="kx-sheet-close" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={10} />
          </button>
        )}
        {!cur ? (
          <p className="kx-followfield-hint">Type anything: a person's name, a journal, a topic, some words, a paper you have, or a feed's address. Then choose what to follow it as.</p>
        ) : (
          <>
            <div className="kx-followfield-head">
              <span className="kx-followfield-kind">{AS_LABEL[cur.as]}</span>
              <h3>
                {cur.kind === "rss" && ok?.title ? ok.title : cur.title}
                {opts.narrow.length + (cur.kind === "topic" && opts.narrowTo ? 1 : 0) > 0 && <small> + {opts.narrow.length + (cur.kind === "topic" && opts.narrowTo ? 1 : 0)}</small>}
              </h3>
              <small>{cur.sub}</small>
            </div>
            {preview && "error" in preview ? (
              <p className="kx-inline-error" role="alert">
                {preview.error}
              </p>
            ) : !ok ? (
              <div className="kx-followfield-volume kx-skeleton" role="status" aria-label="Loading the preview">
                <div className="kx-skeleton-line" />
                <div className="kx-skeleton-line short" />
              </div>
            ) : (
              <PreviewBody preview={ok} candidate={cur} opts={opts} setOpt={setOpt} />
            )}
            <Tuning candidate={cur} opts={opts} setOpt={setOpt} />
            <div className="kx-followfield-opts">
              <label className="kx-follow-pill">
                <small>Checks</small>
                <select aria-label="How often to check" value={interval} onChange={(e) => setEvery((m) => ({ ...m, [cur.key]: Number(e.target.value) }))}>
                  {INTERVALS.map((m) => (
                    <option key={m} value={m}>
                      {intervalLabel(m)}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={10} />
              </label>
              <label className="kx-follow-pill" data-on={dest || undefined}>
                <small>Items go to</small>
                <select aria-label="Where its new items go" value={dest} onChange={(e) => setDest(e.target.value)}>
                  <option value="">Inbox only</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      Inbox and {c.name}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={10} />
              </label>
            </div>
            <div className="kx-followfield-go">
              <span className="kx-followfield-hintkey">{chip === "any" && q.length >= 2 ? "⇥ changes what it follows as" : ""}</span>
              {following ? (
                <button type="button" className="kx-settings-button" disabled>
                  <Icon name="check" size={12} /> Following
                </button>
              ) : (
                <button type="button" className="kx-button-primary" disabled={busy || (!!preview && "error" in preview)} onClick={follow}>
                  {busy ? "Following…" : `Follow ${AS_LABEL[cur.as].toLowerCase()}`} <kbd>↩</kbd>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PreviewBody({ preview, candidate, opts, setOpt }: { preview: Preview; candidate: Candidate; opts: Options; setOpt: (patch: Partial<Options>) => void }) {
  const weeks = preview.weeks?.length ? preview.weeks : null;
  const peak = Math.max(1, ...(weeks ?? [1]));
  const lastWeek = weeks ? weeks[weeks.length - 1] : null;
  const fits = lastWeek != null && preview.fitShare != null ? Math.round(lastWeek * preview.fitShare) : null;
  const rate = rateText(preview.perWeek, preview.perYear) || `${plural(preview.items.length, "recent item")}`;
  // The kernel's suggestions (OpenAlex keywords and topics of the latest works), for a busy
  // search or topic; a topic is narrowed once (it is replaced), a search word by word.
  const topic = candidate.kind === "topic";
  const narrow = opts.onlyFits || (topic && opts.narrowTo) ? [] : (preview.narrow ?? []).filter((n) => (topic ? !!n.config : !!n.query && !opts.narrow.includes(n.query))).slice(0, 4);
  const chosen = [...(topic && opts.narrowTo ? [{ label: opts.narrowTo.label, remove: () => setOpt({ narrowTo: null }) }] : []), ...opts.narrow.map((w) => ({ label: w, remove: () => setOpt({ narrow: opts.narrow.filter((x) => x !== w) }) }))];
  return (
    <>
      <div className="kx-followfield-volume">
        <div>
          <b>{rate}</b>
          <span>
            {lastWeek != null ? `Last week: ${plural(lastWeek, "work")}` : preview.items.length ? `${plural(preview.items.length, "recent work")}` : "Nothing recent"}
            {fits != null && lastWeek ? ` · ${fits} fit your library` : preview.fitShare != null && !weeks ? ` · ${Math.round(preview.fitShare * 100)}% fit your library` : ""}
          </span>
        </div>
        {weeks && (
          <span className="kx-followfield-bars" title="The last 12 weeks" aria-label={`The last 12 weeks: ${weeks.join(", ")}`}>
            {weeks.map((n, i) => (
              <i key={i} style={{ height: `${Math.round((n / peak) * 26) + 2}px` }} />
            ))}
          </span>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="kx-followfield-narrow">
          {chosen.map((c) => (
            <button key={c.label} type="button" data-on onClick={c.remove}>
              {topic && opts.narrowTo?.label === c.label && !("query" in (opts.narrowTo.config ?? {})) ? `only “${c.label}”` : `and “${c.label}”`} <Icon name="close" size={9} />
            </button>
          ))}
        </div>
      )}
      {narrow.length > 0 && (
        <div className="kx-followfield-narrow">
          <span>That's a lot. Narrow it:</span>
          {narrow.map((n) => (
            <button key={n.label} type="button" onClick={() => setOpt(topic ? { narrowTo: n } : { narrow: [...opts.narrow, n.query!] })}>
              + {n.label}
            </button>
          ))}
        </div>
      )}
      <ol className="kx-followfield-samples" aria-label="Sample works">
        {preview.items.slice(0, 3).map((w, i) => (
          <li key={`${i}:${w.title}`}>
            {w.title}
            <span>{[w.authors?.length ? `${w.authors[0]}${w.authors.length > 1 ? " et al." : ""}` : "", candidate.kind !== "venue" ? w.venue : "", w.published ?? w.year].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
        {!preview.items.length && <li className="kx-followfield-none">Nothing from it in the last year yet.</li>}
      </ol>
    </>
  );
}

function Tuning({ candidate, opts, setOpt }: { candidate: Candidate; opts: Options; setOpt: (patch: Partial<Options>) => void }) {
  const check = (on: boolean, label: string, toggle: () => void) => (
    <label className="kx-followfield-check">
      <input type="checkbox" checked={on} onChange={toggle} />
      {label}
    </label>
  );
  return (
    <div className="kx-followfield-tune">
      {candidate.kind === "openalex" && (
        <div className="kx-followfield-seg" role="radiogroup" aria-label="Look in">
          <span>Look in</span>
          {(
            [
              ["title", "Titles"],
              ["abstract", "Titles & abstracts"],
              ["fulltext", "Full text"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={opts.fields === k} onClick={() => setOpt({ fields: k })}>
              {label}
            </button>
          ))}
        </div>
      )}
      {candidate.kind === "author" && check(opts.position !== "any", "Only as first or last author", () => setOpt({ position: opts.position === "any" ? "first" : "any" }))}
      {candidate.kind === "author" && opts.position !== "any" && (
        <div className="kx-followfield-seg" role="radiogroup" aria-label="Author position">
          {(
            [
              ["first", "First author"],
              ["last", "Last author"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={opts.position === k} onClick={() => setOpt({ position: k })}>
              {label}
            </button>
          ))}
        </div>
      )}
      {candidate.kind === "venue" && check(opts.articlesOnly, "Research articles only, no editorials or reviews", () => setOpt({ articlesOnly: !opts.articlesOnly }))}
      {candidate.as !== "citations" && check(opts.onlyFits, "Only what fits my library", () => setOpt({ onlyFits: !opts.onlyFits }))}
    </div>
  );
}
