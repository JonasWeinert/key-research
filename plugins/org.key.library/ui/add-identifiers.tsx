// The Add sheet's identifier field: DOIs, PMIDs, PMCIDs, arXiv ids, ISBNs and article links
// typed or pasted (a whole list at once), each recognised one a token as in the library's
// search field (the same `.kx-search-field` / `.kx-token` pieces). What a piece of text is,
// is read by the host (`web_read_identifiers`, key-store's `read_identifiers`); text it
// does not recognise stays in the field, editable and flagged. Return looks each token up
// and adds it (`web_add_identifiers`, one call per token so each shows its own progress); a
// link is first resolved to its DOI (`scholarly_lookup_resource`).
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke, Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { moveSource } from "./source-move";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

export type IdKind = "doi" | "arxiv" | "pmid" | "pmcid" | "isbn";
type TokenKind = IdKind | "url";
interface Pasted {
  text: string;
  identifier: { kind: IdKind; value: string } | null;
}
interface Outcome {
  text: string;
  kind?: IdKind;
  value?: string;
  status: "added" | "exists" | "notFound" | "invalid" | "failed";
  sourceId?: string;
  title?: string;
  message?: string;
  pdf?: boolean;
}
type TokenState = "ready" | "looking" | Outcome["status"];
export interface IdToken {
  id: number;
  kind: TokenKind;
  value: string;
  state: TokenState;
  sourceId?: string;
  title?: string;
  message?: string;
  pdf?: boolean;
}

const KIND: Record<TokenKind, { label: string; icon: IconName }> = {
  doi: { label: "DOI", icon: "doi" },
  arxiv: { label: "arXiv", icon: "doi" },
  pmid: { label: "PMID", icon: "doi" },
  pmcid: { label: "PMCID", icon: "doi" },
  isbn: { label: "ISBN", icon: "isbn" },
  url: { label: "Link", icon: "link" },
};
const STATUS: Record<Exclude<TokenState, "ready">, { label: string; icon: IconName; tone: string }> = {
  looking: { label: "Looking it up…", icon: "sync", tone: "busy" },
  added: { label: "Added", icon: "check", tone: "ok" },
  exists: { label: "Already in library", icon: "books", tone: "info" },
  notFound: { label: "Not found", icon: "notFound", tone: "muted" },
  invalid: { label: "Not an identifier", icon: "warning", tone: "muted" },
  failed: { label: "Couldn’t look it up", icon: "warning", tone: "warn" },
};
const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());
/** The token as the host reads it back, unmistakably of its kind. */
const queryText = (t: Pick<IdToken, "kind" | "value">) => (t.kind === "arxiv" ? `arXiv:${t.value}` : t.kind === "pmid" ? `PMID ${t.value}` : t.kind === "isbn" ? `ISBN ${t.value}` : t.value);
const sameToken = (a: Pick<IdToken, "kind" | "value">, b: Pick<IdToken, "kind" | "value">) => a.kind === b.kind && a.value.toLowerCase() === b.value.toLowerCase();
const message = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");
/** Lookups running at once: enough to feel quick, few enough to be polite to the services. */
const AT_ONCE = 2;

export interface IdentifierFieldHandle {
  focus(): void;
  /** Reads `text` as if pasted into the field. */
  paste(text: string): void;
}

export const IdentifierField = forwardRef<
  IdentifierFieldHandle,
  {
    invoke: Invoke;
    workspaceId: string;
    collectionId?: string;
    initialText?: string;
    /** Each source the lookups add, as it is added. */
    onAdded: (source: Source) => void;
    /** One identifier was asked for and added: nothing more to say. */
    onSingleAdded?: () => void;
    onBusy?: (busy: boolean) => void;
  }
>(function IdentifierField({ invoke, workspaceId, collectionId, initialText = "", onAdded, onSingleAdded, onBusy }, ref) {
  const [tokens, setTokens] = useState<IdToken[]>([]);
  const [draft, setDraft] = useState("");
  /** The draft was read and is not an identifier. */
  const [flagged, setFlagged] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [findPdf, setFindPdf] = useState(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const nextId = useRef(1);
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  const patch = (id: number, change: Partial<IdToken>) => {
    if (!live.current) return;
    tokensRef.current = tokensRef.current.map((t) => (t.id === id ? { ...t, ...change } : t));
    setTokens(tokensRef.current);
  };

  /** Reads `text` with the host: recognised pieces become tokens, the rest stays in the field.
   *  With `whole`, nothing changes unless all of it is recognised (a space typed mid-entry). */
  const read = async (text: string, whole = false): Promise<IdToken[]> => {
    if (!text.trim()) return tokensRef.current;
    setReading(true);
    try {
      const pasted = await invoke<Pasted[]>("web_read_identifiers", { text }, workspaceId);
      if (!live.current) return tokensRef.current;
      const found: Pick<IdToken, "kind" | "value">[] = [];
      const rest: string[] = [];
      for (const p of pasted ?? []) {
        if (p.identifier) found.push(p.identifier);
        else if (isLink(p.text)) found.push({ kind: "url", value: p.text.trim() });
        else rest.push(p.text);
      }
      if (whole && rest.length) return tokensRef.current;
      const added: IdToken[] = [];
      for (const f of found) {
        if ([...tokensRef.current, ...added].some((t) => sameToken(t, f))) continue;
        added.push({ id: nextId.current++, ...f, state: "ready" });
      }
      tokensRef.current = [...tokensRef.current, ...added];
      setTokens(tokensRef.current);
      // What was typed since the read was sent stays behind what could not be read.
      const typedSince = draftRef.current.startsWith(text) ? draftRef.current.slice(text.length) : "";
      const left = rest.join(" ") + typedSince;
      draftRef.current = left;
      setDraft(left);
      setFlagged(rest.length > 0);
      setError("");
    } catch (e) {
      if (live.current) setError(message(e));
    } finally {
      if (live.current) setReading(false);
    }
    return tokensRef.current;
  };

  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    paste: (text) => void read(`${draftRef.current} ${text}`.trim()),
  }));
  useEffect(() => {
    if (initialText.trim()) {
      setDraft(initialText);
      draftRef.current = initialText;
      void read(initialText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lookUp = async (token: IdToken): Promise<Partial<IdToken>> => {
    let text = queryText(token);
    if (token.kind === "url") {
      const found = await libraryAction("library.scholarly.lookup", { workspaceId, resource: token.value });
      if (!found?.doi) return { state: "notFound", message: "No DOI was found for this link" };
      text = found.doi;
    }
    const outcome = (await invoke<Outcome[]>("web_add_identifiers", { text, collectionId: collectionId ?? null, findPdf }, workspaceId))?.[0];
    if (!outcome) return { state: "notFound" };
    return { state: outcome.status, sourceId: outcome.sourceId, title: outcome.title, message: outcome.message, pdf: outcome.pdf };
  };

  /** Return: what is still typed is read, then every token not yet looked up is. */
  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const all = await read(draftRef.current);
      const waiting = all.filter((t) => t.state === "ready" || t.state === "failed");
      const single = all.length === 1 && waiting.length === 1;
      let next = 0;
      let first: string | undefined;
      const worker = async () => {
        while (next < waiting.length && live.current) {
          const token = waiting[next++];
          patch(token.id, { state: "looking", message: undefined });
          try {
            const result = await lookUp(token);
            patch(token.id, result);
            if (result.state === "added" && result.sourceId) {
              first ??= result.sourceId;
              libraryChanged();
            }
          } catch (e) {
            patch(token.id, { state: "failed", message: message(e) });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, worker));
      if (first) {
        const source = await invoke<Source | null>("store_source", { id: first }, workspaceId).catch(() => null);
        if (source && live.current) onAdded(source);
        if (single && live.current) onSingleAdded?.();
      }
    } finally {
      if (live.current) setBusy(false);
    }
  };

  /** A link no DOI was found for is still a page worth keeping. */
  const saveAsPage = async (token: IdToken) => {
    patch(token.id, { state: "looking", message: undefined });
    try {
      const out = await moveSource(workspaceId, { kind: "web", itemType: "webpage", title: token.value, url: token.value }, { kind: "link", label: "a pasted link", url: token.value }, { collectionId: collectionId ?? null });
      const id = out.source?.id ?? out.sourceId ?? undefined;
      patch(token.id, { state: out.created ? "added" : "exists", sourceId: id, title: out.source?.title || token.value, message: "Saved as a web page" });
      libraryChanged();
    } catch (e) {
      patch(token.id, { state: "failed", message: message(e) });
    }
  };

  const ready = tokens.filter((t) => t.state === "ready" || t.state === "failed").length;
  const done = tokens.filter((t) => t.state !== "ready");
  const tally = {
    added: tokens.filter((t) => t.state === "added").length,
    exists: tokens.filter((t) => t.state === "exists").length,
    missing: tokens.filter((t) => t.state === "notFound" || t.state === "failed" || t.state === "invalid").length,
  };
  const counts = new Map<TokenKind, number>();
  for (const t of tokens) if (t.state === "ready") counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  const status = busy
    ? `Looking up ${tokens.filter((t) => t.state === "looking").length || ""}…`.replace(" …", "…")
    : flagged && draft.trim()
      ? "Not recognised as a DOI, PMID, PMCID, arXiv ID, ISBN or link. Edit it or remove it."
      : counts.size
        ? [...counts].map(([kind, n]) => `${n} ${KIND[kind].label}${n === 1 ? "" : "s"}`).join(", ")
        : reading
          ? "Reading…"
          : "";
  const canAdd = !busy && (ready > 0 || !!draft.trim());
  return (
    <form
      className="kx-add-ids"
      aria-label="Add by identifier"
      onSubmit={(e) => {
        e.preventDefault();
        if (canAdd) void add();
      }}
    >
      <div
        className="kx-search-field kx-add-ids-field"
        data-flagged={(flagged && !!draft.trim()) || undefined}
        onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), input.current?.focus())}
      >
        {tokens.map((t) => {
          const kind = KIND[t.kind];
          const state = t.state === "ready" ? undefined : STATUS[t.state];
          return (
            <span key={t.id} className="kx-token kx-add-token" data-kind={t.kind} data-state={t.state} data-tone={state?.tone} title={[`${kind.label} ${t.value}`, state?.label, t.title].filter(Boolean).join(" · ")}>
              {t.state === "looking" ? <Waiting kind="details" size={10} className="kx-add-spinner" /> : <Icon name={state?.icon ?? kind.icon} size={11} />}
              <span className="kx-token-scope">{kind.label}</span>
              <span className="kx-token-value">{t.kind === "url" ? t.value.replace(/^https?:\/\/(www\.)?/i, "") : t.value}</span>
              <button type="button" aria-label={`Remove ${kind.label} ${t.value}`} disabled={t.state === "looking"} onClick={() => (setTokens(tokens.filter((other) => other !== t)), input.current?.focus())}>
                <Icon name="close" size={8} />
              </button>
            </span>
          );
        })}
        <textarea
          ref={input}
          rows={1}
          autoFocus
          spellCheck={false}
          className="kx-search-input"
          data-empty={!draft || undefined}
          data-autofocus
          aria-label="Identifiers"
          aria-describedby="kx-add-ids-status"
          aria-invalid={(flagged && !!draft.trim()) || undefined}
          placeholder={tokens.length ? "Add another" : "Paste or type DOIs, PMIDs, arXiv IDs, ISBNs or article links"}
          value={draft}
          onChange={(e) => {
            const value = e.target.value;
            draftRef.current = value;
            setDraft(value);
            setFlagged(false);
            // A comma, semicolon or line break ends an entry; a space does when what stands
            // before it reads as identifiers ("PMID 123" keeps its space until it does).
            if (/[,;\n]\s*$/.test(value)) void read(value);
            else if (/\S\s$/.test(value)) void read(value, true);
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (!text.trim()) return;
            e.preventDefault();
            const el = e.currentTarget;
            const joined = `${draft.slice(0, el.selectionStart)}${text}${draft.slice(el.selectionEnd)}`;
            draftRef.current = joined;
            setDraft(joined);
            void read(joined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canAdd) void add();
            } else if (e.key === "Backspace" && !draft && tokens.length && e.currentTarget.selectionStart === 0) {
              e.preventDefault();
              const last = tokens[tokens.length - 1];
              if (last.state !== "looking") setTokens(tokens.slice(0, -1));
            }
          }}
        />
      </div>
      <div className="kx-add-ids-meta">
        <span id="kx-add-ids-status" role="status" data-flagged={(flagged && !!draft.trim()) || undefined}>
          {status}
        </span>
        <label className="kx-check">
          <input type="checkbox" checked={findPdf} onChange={(e) => setFindPdf(e.target.checked)} />
          Find open-access PDFs
        </label>
        <button type="submit" className="kx-button-primary" disabled={!canAdd}>
          {busy ? "Adding…" : ready > 1 ? `Add ${ready}` : "Add"}
          {!busy && <kbd aria-hidden="true">↩</kbd>}
        </button>
      </div>
      {done.length > 0 && (
        <section className="kx-identifier-results kx-add-ids-results" aria-label="Results">
          <p className="kx-identifier-tally" aria-live="polite">
            {[tally.added && `${tally.added} added`, tally.exists && `${tally.exists} already in library`, tally.missing && `${tally.missing} not added`, busy && "looking up the rest…"].filter(Boolean).join(" · ") || "Looking up…"}
          </p>
          <ul>
            {done.map((t) => {
              const state = STATUS[t.state as Exclude<TokenState, "ready">];
              const label = `${KIND[t.kind].label} ${t.value}`;
              return (
                <li key={t.id} data-status={t.state} data-tone={state.tone}>
                  {t.state === "looking" ? <Waiting kind="details" size={11} className="kx-add-spinner" /> : <Icon name={state.icon} size={13} />}
                  <span className="kx-identifier-row-text">
                    <strong>{t.title || t.value}</strong>
                    <small>{[label, t.message || state.label, t.state === "added" && t.pdf ? "with PDF" : ""].filter(Boolean).join(" · ")}</small>
                  </span>
                  {t.kind === "url" && t.state === "notFound" && (
                    <button type="button" className="kx-identifier-open" onClick={() => void saveAsPage(t)}>
                      Save as web page
                    </button>
                  )}
                  {t.sourceId && (
                    <button type="button" className="kx-identifier-open" onClick={() => openItemAt({ kind: "source", id: t.sourceId! }, "tab", t.title || t.value)}>
                      Open
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {error && <p className="kx-inline-error">{error}</p>}
    </form>
  );
});
