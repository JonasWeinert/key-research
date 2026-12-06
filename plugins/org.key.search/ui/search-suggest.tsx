// The search plugin's side of the search field (search-field.tsx, the shell's): suggestions as
// you type (people, journals, tags, collections, years, property values, then "… contains"),
// readings of the query and the filter builder.
import { useEffect, useMemo, useRef, useState } from "react";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Highlight, prefixPattern } from "./search-highlight";
import { FilterBuilder, FilterBuilderButton, fieldNamed, fieldsStarting, parseQuery, useFilterFields, type DetectedKind, type Detection, type FilterField } from "./deps";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import SearchField, { FIELD, filterKey, provideSearchField, storeFilters, tokenScope, type SearchFieldItem, type SearchFieldSource, type SearchFieldSuggestArgs, type SearchFilter } from "../../../apps/key-office/apps/key/src/renderer/search-field";

export default SearchField;
export { filterKey, restAfterPick, storeFilters, type SearchFilter } from "../../../apps/key-office/apps/key/src/renderer/search-field";

interface Suggestion {
  filter: Omit<SearchFilter, "label">;
  label: string;
  count: number;
}
type MenuItem = SearchFieldItem;

const ID_NAME: Record<string, string> = { doi: "DOI", arxiv: "arXiv", pmid: "PMID", pmcid: "PMCID", isbn: "ISBN" };

const KIND_NAME: Record<DetectedKind, string> = { source: "Sources", note: "Notes", record: "Pages", canvas: "Canvases", highlight: "Highlights" };
// Specific matches come first, in this order; a typed year leads.
const ORDER = ["year", "citations", "creator", "container", "topic", "keyword", "tag", "collection", "funder", "property"];
const CONTAINS: [string, string][] = [
  ["creator", "Author contains"],
  ["title", "Title contains"],
  ["container", "Journal contains"],
  ["notes", "Notes contain"],
  ["fulltext", "Full text contains"],
];

/** When each workspace's search model was last asked to start (a focused field asks at most
 *  every 30 s; the host does nothing when it runs). */
const warmed = new Map<string, number>();
/** A search field got focus: the workspace's search model starts now if it stopped while
 *  unused (key-embed's SEARCH_IDLE), so the query typed next has vectors. Keyword results
 *  never wait for it. */
export function warmSearchModel(workspaceId: string, now = Date.now()): boolean {
  if (!workspaceId || now - (warmed.get(workspaceId) ?? -Infinity) < 30_000) return false;
  warmed.set(workspaceId, now);
  void Promise.resolve()
    .then(() => libraryAction("search.index.control", { workspaceId, action: "warm" }))
    .catch(() => {});
  return true;
}

function useLibrarySuggestions({ invoke, workspaceId, view, text, onText, filters, inputRef, menu, onKinds, onAddIdentifier }: SearchFieldSuggestArgs) {
  const fields = useFilterFields(invoke, workspaceId);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const request = useRef(0);
  // A newer keystroke's lookup replaces this box's older one still waiting for the host.
  const supersede = useRef(`suggest:${Math.random().toString(36).slice(2)}`);
  const typed = text.trim();

  // Focus starts the search model (it stops after a few minutes unused).
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const focused = () => warmSearchModel(workspaceId);
    if (document.activeElement === input) focused();
    input.addEventListener("focus", focused);
    return () => input.removeEventListener("focus", focused);
  }, [inputRef, workspaceId]);

  // The host's reading of the query (identifiers, years, citations, kinds, the workspace's
  // tag and collection names). A short debounce: it answers in a millisecond or two.
  const [parsed, setParsed] = useState<{ text: string; detections: Detection[] }>({ text: "", detections: [] });
  const wantsKinds = !!onKinds;
  useEffect(() => {
    if (typed.length < 3) return setParsed({ text: typed, detections: [] });
    let live = true;
    const t = setTimeout(() => {
      void parseQuery(invoke, workspaceId, typed, wantsKinds)
        .catch(() => [])
        .then((detections) => live && setParsed({ text: typed, detections }));
    }, 30);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [typed, wantsKinds, invoke, workspaceId]);
  // A reading of older text stays shown only while it still starts the query.
  const detections = parsed.text === typed || typed.startsWith(parsed.text) ? parsed.detections : [];

  useEffect(() => {
    const id = ++request.current;
    if (typed.length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      void invoke<Suggestion[]>("store_suggest", { ...view, text: typed, perGroup: 4, filters: storeFilters(filters), $supersede: supersede.current }, workspaceId)
        .then((found) => id === request.current && setSuggestions(found))
        .catch(() => id === request.current && setSuggestions([]));
    }, 110);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, workspaceId, JSON.stringify(view), filters]);

  const pattern = useMemo(() => prefixPattern(typed), [typed]);
  const items = useMemo<MenuItem[]>(() => {
    if (!typed) return [];
    const taken = new Set(filters.map(filterKey));
    // Readings of the query lead, shown as the tokens they would add; nothing applies until picked.
    const detected = detections
      .map((d) => ({ ...d, filters: d.filters.filter((f) => !taken.has(filterKey(f))) }))
      .filter((d) => d.filters.length || d.kinds?.length)
      .map(
        (d): MenuItem => ({
          key: `detected:${d.id}:${d.filters.map(filterKey).join("|")}:${d.kinds?.join() ?? ""}`,
          filters: d.filters,
          icon: d.filters.length ? (FIELD[d.filters[0].field] ?? FIELD.property).icon : "filter",
          detected: { rest: d.rest, kinds: d.kinds, read: parsed.text },
          content: (
            <>
              {d.filters.map((f) => (
                <span key={filterKey(f)} className="kx-suggest-token" data-field={f.field}>
                  {tokenScope(f) && <span className="kx-suggest-token-scope">{tokenScope(f)}</span>}
                  {f.label}
                </span>
              ))}
              {d.kinds?.map((k) => (
                <span key={k} className="kx-suggest-token" data-kind={k}>
                  <span className="kx-suggest-token-scope">Show</span>
                  {KIND_NAME[k]}
                </span>
              ))}
              {d.rest && (
                <span className="kx-suggest-scope">
                  {" "}
                  and search <span className="kx-suggest-value">{d.rest}</span>
                </span>
              )}
            </>
          ),
        }),
      );
    const offered = new Set(detected.flatMap((d) => d.filters.map(filterKey)));
    const specific = [...suggestions]
      .sort((a, b) => ORDER.indexOf(a.filter.field) - ORDER.indexOf(b.filter.field))
      .filter((s) => !taken.has(filterKey(s.filter)) && !(detected.length && offered.has(filterKey(s.filter))))
      .slice(0, 8)
      .map((s): MenuItem => {
        const field = FIELD[s.filter.field] ?? FIELD.property;
        const filter: SearchFilter = { ...s.filter, op: s.filter.op ?? "is", label: s.label };
        return {
          key: filterKey(filter),
          filters: [filter],
          icon: field.icon,
          count: s.count,
          content: (
            <>
              <span className="kx-suggest-value">
                {s.filter.field === "property" && <span className="kx-suggest-scope">{s.filter.key}: </span>}
                <Highlight text={s.label} pattern={pattern} />
              </span>
              {s.filter.field !== "creator" && s.filter.field !== "citations" && <span className="kx-suggest-scope"> — {field.label}</span>}
            </>
          ),
        };
      });
    const generic = CONTAINS.map(([field, phrase]): MenuItem => {
      const filter: SearchFilter = { field, op: "contains", value: typed, label: typed };
      return {
        key: filterKey(filter),
        filters: [filter],
        icon: FIELD[field].icon,
        content: (
          <>
            <span className="kx-suggest-scope">{phrase}: </span>
            <span className="kx-suggest-value">{typed}</span>
          </>
        ),
      };
    }).filter((item) => !taken.has(item.key));
    // "rat" → "rating:" (and its values once the colon is typed): the field's name goes into the text.
    const lastWord = text.match(/(?:^|\s)(-?)("?[^\s:"<>=!]*"?)(:?)([^\s]*)$/);
    const completions: MenuItem[] = [];
    if (lastWord && fields.length) {
      const [, minus, name, colon, after] = lastWord;
      const head = text.slice(0, text.length - (name.length + colon.length + after.length + minus.length));
      const put = (typedText: string) => () => {
        onText(`${head}${minus}${typedText}`);
        inputRef.current?.focus();
      };
      if (!colon) {
        for (const f of fieldsStarting(fields, name.replace(/"/g, ""), 3)) {
          completions.push({
            key: `field:${f.id}`,
            filters: [],
            icon: (FIELD[f.field] ?? FIELD.property).icon,
            action: put(`${f.id}:`),
            content: <FieldHint field={f} />,
          });
        }
      } else {
        const f = fieldNamed(fields, name.replace(/"/g, ""));
        const values = f?.type === "boolean" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : (f?.options ?? []);
        for (const option of values.filter((o) => !after || o.label.toLowerCase().startsWith(after.toLowerCase().replace(/"/g, ""))).slice(0, 6)) {
          const v = /^[\p{L}\p{N}_.\-/]+$/u.test(option.value) ? option.value : `"${option.value}"`;
          completions.push({
            key: `value:${f!.id}:${option.value}`,
            filters: [],
            icon: (FIELD[f!.field] ?? FIELD.property).icon,
            action: put(`${f!.id}:${v} `),
            content: (
              <>
                <span className="kx-suggest-scope">{f!.label}: </span>
                <span className="kx-suggest-value">{option.label}</span>
              </>
            ),
          });
        }
      }
    }
    const seen = new Set<string>();
    const adds: MenuItem[] = onAddIdentifier
      ? detections.flatMap((d) =>
          d.add
            ? [
                {
                  key: `add:${d.add.kind}:${d.add.value}`,
                  filters: [],
                  icon: "addToLibrary" as IconName,
                  action: () => onAddIdentifier(d.add!),
                  content: (
                    <>
                      Add <span className="kx-suggest-value">{ID_NAME[d.add.kind] ?? ""} {d.add.value}</span> to library
                    </>
                  ),
                },
              ]
            : [],
        )
      : [];
    return [...detected, ...adds, ...completions, ...specific, ...(menu === "inline" ? [] : generic)].filter((item) => !seen.has(item.key) && !!seen.add(item.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, detections, typed, filters, pattern, !!onAddIdentifier, fields, menu]);
  return { items, explain: (key: string) => detections.find((d) => key.startsWith(`detected:${d.id}:`))?.explain };
}

export const librarySearchField: SearchFieldSource = {
  useSuggestions: useLibrarySuggestions,
  renderBuilder: ({ invoke, workspaceId, open, buttonRef, onToggle, onClose, onAdd, onInsert }) => (
    <>
      <FilterBuilderButton open={open} buttonRef={buttonRef} onClick={onToggle} />
      {open && <FilterBuilder invoke={invoke} workspaceId={workspaceId} anchor={buttonRef} onAdd={onAdd} onInsert={onInsert} onClose={onClose} />}
    </>
  ),
};
provideSearchField(librarySearchField);

/** A field's name in the suggestions: what it filters and an example. */
function FieldHint({ field }: { field: FilterField }) {
  return (
    <>
      <span className="kx-suggest-value">{field.id}:</span>
      <span className="kx-suggest-scope">
        {" "}
        {field.label} · {field.help}
        {field.examples[0] && <> · e.g. {field.examples[0]}</>}
      </span>
    </>
  );
}
