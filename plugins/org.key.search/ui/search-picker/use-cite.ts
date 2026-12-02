// The citation the picker builds in cite mode: its works in order (each with a locator,
// prefix, suffix and whether its author is left out), the short descriptions rows and chips
// show, what the empty field offers (the document's works, what is open, what was cited
// lately) and the citation as the document will show it.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import type { CiteItem, CitedWork, CiteQuery } from "../../../org.key.citations/ui/api";
import { CITATIONS_OFF, citationsFinder } from "../../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { WebHit, WebSearchState } from "../../../org.key.web/ui/api";
import { plainError as errorText } from "../../../../apps/key-office/apps/key/src/shared/plain-error";
import { toast } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import { addWork } from "./add-work";

/** What the picker cites for: a new citation or one being edited, in a document or note. */
export interface CiteOptions {
  /** "insert" a new citation (default) or "edit" one (Update, and Remove citation). */
  mode?: "insert" | "edit";
  /** The citation's works, in order (edit), or works to start with. */
  initial?: CiteItem[];
  /** Search text to start with (what followed `@`). */
  query?: string;
  /** Works the document cites already, with how often. */
  cited?: { id: string; count: number }[];
  /** The text around the caret, shown with the citation. */
  context?: { before: string; after: string };
  /** Footnote styles say so and preview the note. */
  styleClass?: "in-text" | "note";
  /** The document's style and language for the preview (else Settings'). */
  style?: string;
  locale?: string;
  /** CSL-JSON of the document-only works ("doc:" ids) among `cited` and `initial`. */
  documentItems?: unknown[];
  /** The works in order; `[]` removes the citation (edit mode). Called once. */
  onCommit(items: CiteItem[]): void;
}

/** org.key.citations' cite query and works (the cite mode exists only while it is on). */
function finder() {
  const f = citationsFinder();
  if (!f) throw new Error(CITATIONS_OFF);
  return f;
}

export type Locator = CiteQuery["locator"];

function dedupe(items: CiteItem[]) {
  const seen = new Set<string>();
  return items.filter((i) => i.id && !seen.has(i.id) && (seen.add(i.id), true)).map((i) => ({ ...i }));
}

export function useCite(invoke: Invoke, workspaceId: string, options: CiteOptions | undefined) {
  const on = !!options;
  const [basket, setBasket] = useState<CiteItem[]>(() => dedupe(options?.initial ?? []));
  // The document's own works are described by the document; the library describes the rest.
  const [works, setWorks] = useState<Record<string, CitedWork>>(() => Object.fromEntries((options?.documentItems ?? []).flatMap((item) => finder().cslWork(item) ?? []).map((w) => [w.id, w])));
  const [preview, setPreview] = useState<{ text: string; failed?: boolean }>({ text: "" });
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [recent, setRecent] = useState<{ label: string; ids: string[] }>({ label: "Recently cited", ids: [] });
  const [adding, setAdding] = useState<Record<string, boolean>>({});
  const [said, say] = useState("");
  const committed = useRef(false);
  const counts = useMemo(() => new Map((options?.cited ?? []).map((c) => [c.id, c.count])), [options?.cited]);

  useEffect(() => {
    if (!on) return;
    let live = true;
    void finder().openWorkIds(workspaceId).then((ids) => live && setOpenIds(ids));
    const ids = finder().recentWorkIds(workspaceId);
    if (ids.length) setRecent({ label: "Recently cited", ids });
    else
      void finder().recentlyAdded(invoke, workspaceId)
        .then((found) => {
          if (!live) return;
          setWorks((w) => ({ ...Object.fromEntries(found.map((f) => [f.id, f])), ...w }));
          setRecent({ label: "Recently added", ids: found.map((f) => f.id) });
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [on, invoke, workspaceId]);

  // The citation as the document will show it, a moment after the basket changes.
  const items = basket.map((item) => finder().cleanItem(item));
  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    if (!on || !items.length) return setPreview({ text: "" });
    let live = true;
    const timer = window.setTimeout(
      () =>
        void finder().previewCitation(invoke, workspaceId, items, { style: options?.style, locale: options?.locale, note: options?.styleClass === "note", documentItems: options?.documentItems })
          .then((formatted) => live && setPreview({ text: formatted }))
          .catch(() => live && setPreview({ text: "", failed: true })),
      160,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, itemsKey, options?.style, options?.locale, options?.styleClass]);

  const nameOf = (id: string) => works[id]?.title ?? "the work";
  const has = (id: string) => basket.some((b) => b.id === id);

  /** Puts a work in the citation (with a locator), or sets the locator of one already in it. */
  const add = (id: string, locator?: Locator) => {
    setBasket((list) => {
      const at = list.findIndex((b) => b.id === id);
      const patch = locator ? { label: locator.label, locator: locator.locator } : {};
      if (at >= 0) return locator ? list.map((b, i) => (i === at ? { ...b, ...patch } : b)) : list;
      return [...list, { id, ...patch }];
    });
    say(`Added ${nameOf(id)}${locator ? `, ${finder().locatorText(locator)}` : ""}`);
  };
  const remove = (id: string) => {
    setBasket((list) => list.filter((b) => b.id !== id));
    say(`Removed ${nameOf(id)}`);
  };
  const update = (id: string, patch: Partial<CiteItem>) => setBasket((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (id: string, to: number) =>
    setBasket((list) => {
      const from = list.findIndex((b) => b.id === id);
      if (from < 0 || to < 0 || to >= list.length || to === from) return list;
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });

  /** Commits these works (the basket, or the basket with one more). */
  const commit = (extra?: { id: string; locator?: Locator }) => {
    if (!options || committed.current) return;
    let list = items;
    if (extra && !list.some((b) => b.id === extra.id)) list = [...list, finder().cleanItem({ id: extra.id, ...(extra.locator ? { label: extra.locator.label, locator: extra.locator.locator } : {}) })];
    if (!list.length) return;
    committed.current = true;
    finder().rememberCited(
      workspaceId,
      list.map((b) => b.id),
    );
    options.onCommit(list);
  };
  const removeCitation = () => {
    if (!options || committed.current) return;
    committed.current = true;
    options.onCommit([]);
  };

  /** A work found online joins the library (its PDF follows on its own); its id after. */
  const addFromWeb = async (hit: WebHit, web: WebSearchState, query: string): Promise<string | undefined> => {
    const known = web.inLibrary[hit.key];
    if (known) return known;
    if (adding[hit.key]) return;
    setAdding((a) => ({ ...a, [hit.key]: true }));
    try {
      const added = await addWork(invoke, workspaceId, hit, { origin: { kind: "cite-finder", label: query ? `citation search “${query}”` : "a citation search", query: query || null } });
      web.noted(hit.key, added.sourceId);
      if (added.source) setWorks((w) => ({ ...w, [added.sourceId]: finder().workOf(added.source!) }));
      return added.sourceId;
    } catch (e) {
      toast(`Couldn't add it: ${errorText(e)}`);
    } finally {
      setAdding(({ [hit.key]: _, ...rest }) => rest);
    }
  };

  return { on, invoke, workspaceId, setWorks, basket, works, preview, openIds, recent, adding, said, counts, items, has, add, remove, update, move, commit, removeCitation, addFromWeb };
}

export type CiteState = ReturnType<typeof useCite>;

/** Describes the works rows and chips show, in one batch for those not known yet. */
export function useDescribedWorks(cite: CiteState, ids: string[]) {
  const { on, invoke, workspaceId, works, setWorks, basket } = cite;
  const needed = [...new Set([...ids, ...basket.map((b) => b.id)])].filter((id) => !works[id]);
  const neededKey = needed.join("\u0000");
  useEffect(() => {
    if (!on || !needed.length) return;
    let live = true;
    void finder().describeWorks(invoke, workspaceId, needed)
      .then((found) => live && setWorks((w) => ({ ...w, ...Object.fromEntries(found.map((f) => [f.id, f])) })))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, neededKey]);
}
