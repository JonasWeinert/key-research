// Navigation pane (egui panes/nav.rs): search box, Headings outline (collapsible), Pages
// thumbnails and search Results with the hit marked.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, Notice, PaneTabs, Placeholder, SearchBox, onEditor, pane, useLive } from "./kit";

type Tab = "headings" | "pages" | "results";
interface Heading {
  /** Outline level, 0 = Heading 1. */
  level: number;
  text: string;
  page: number;
  target: unknown;
}
interface Hit {
  start: unknown;
  end: unknown;
  before?: string;
  text?: string;
  after?: string;
  page?: number;
}

// Ctrl+F asks for the search box (`{focus: "navSearch"}`); the request may come before the pane mounts.
let focusSearch = false;
const focusListeners = new Set<() => void>();
export function requestNavSearch() {
  focusSearch = true;
  for (const l of focusListeners) l();
}

function Navigation({ editor }: { editor: EditorController }) {
  const [tab, setTab] = useState<Tab>("headings");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<{ count: number; items: Hit[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const take = () => {
      if (!focusSearch) return;
      focusSearch = false;
      setTab("results");
      const sel = editor.state.selection.text;
      if (sel && !/[\r\n]/.test(sel) && [...sel].length <= 255) setQuery(sel);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    };
    focusListeners.add(take);
    take();
    return () => void focusListeners.delete(take);
  }, [editor]);

  // Every match highlighted on the pages while the box has a search, as in Word (the host's
  // `find.highlight`; it draws them through the patches' `find`). Off when the search is cleared
  // or the pane closes.
  const highlight = (on: boolean) => editor.client.run("cmd.run", { doc: editor.state.doc, id: "find.highlight", params: { value: on } }).then((r) => editor.apply(r.patch), () => {});
  useEffect(() => () => void highlight(false), [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search as the user types (Word's incremental find).
  useEffect(() => {
    if (!query) {
      setHits(null);
      void highlight(false);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await engine<{ count: number; matches?: { start: unknown; end: unknown }[] }>(editor, "edit.find", { text: query });
        let items: Hit[] = r.matches ?? [];
        try {
          // Context around each hit, when the host offers it.
          const ctx = await editor.client.run("query", { doc: editor.state.doc, name: "find.results", params: { limit: 500 } });
          if (Array.isArray(ctx)) items = ctx as Hit[];
        } catch {
          /* positions only */
        }
        if (live) {
          setHits({ count: r.count, items });
          setError(null);
          void highlight(true);
        }
      } catch (e) {
        if (live) setError(errorText(e));
      }
    }, 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [editor, query]);

  return (
    <div>
      <SearchBox
        inputRef={input}
        value={query}
        placeholder="Search document"
        onChange={(v) => {
          setQuery(v);
          if (v) setTab("results");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void engine(editor, e.shiftKey ? "edit.findPrevious" : "edit.findNext", { text: query }).catch(() => {});
          } else if (e.key === "Escape") {
            setQuery("");
          }
        }}
      />
      <PaneTabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          ["headings", "Headings"],
          ["pages", "Pages"],
          ["results", "Results"],
        ]}
      />
      {error && <Notice tone="bad">{error}</Notice>}
      {tab === "headings" && <Headings editor={editor} />}
      {tab === "pages" && <Pages editor={editor} />}
      {tab === "results" && <Results editor={editor} query={query} hits={hits} />}
    </div>
  );
}

function Headings({ editor }: { editor: EditorController }) {
  const { data, error } = useLive(editor, () => editor.client.run("query.outline", { doc: editor.state.doc }) as Promise<Heading[]>);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const caretPage = useEditorState((s) => s.selection.caret?.page ?? 0);
  const items = data ?? [];
  const keyOf = (h: Heading, i: number) => `${i}:${h.text}`;
  const rows = useMemo(() => {
    const out: { h: Heading; i: number; parent: boolean; open: boolean }[] = [];
    let hideBelow: number | null = null;
    items.forEach((h, i) => {
      const parent = items[i + 1] ? items[i + 1]!.level > h.level : false;
      const open = !(parent && collapsed.has(keyOf(h, i)));
      if (hideBelow != null && h.level > hideBelow) return;
      hideBelow = open ? null : h.level;
      out.push({ h, i, parent, open });
    });
    return out;
  }, [items, collapsed]);
  // The heading the caret is under: the last one at or before the caret's page.
  const current = useMemo(() => {
    let at = -1;
    items.forEach((h, i) => {
      if (h.page <= caretPage) at = i;
    });
    return at;
  }, [items, caretPage]);
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data && !items.length)
    return (
      <Placeholder>
        {"Create an interactive outline of your document.\n\nIt's a great way to keep track of where you are or quickly move your content around.\n\nTo get started, go to the Home tab and apply Heading styles to the headings in your document."}
      </Placeholder>
    );
  const toggle = (k: string, all = false) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (all) {
        const close = !n.has(k);
        items.forEach((h, i) => {
          if (items[i + 1] && items[i + 1]!.level > h.level) (close ? n.add(keyOf(h, i)) : n.delete(keyOf(h, i)));
        });
      } else if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  return (
    <div role="tree" aria-label="Headings">
      {rows.map(({ h, i, parent, open }) => {
        const k = keyOf(h, i);
        return (
          <button
            key={k}
            type="button"
            role="treeitem"
            aria-expanded={parent ? open : undefined}
            aria-current={i === current || undefined}
            className="kdxp-row"
            style={{ paddingLeft: 4 + Math.max(0, h.level) * 14 }}
            onClick={() => void engine(editor, "caret.set", h.target && typeof h.target === "object" && "pos" in h.target ? h.target : { pos: h.target }).catch(() => engine(editor, "edit.goto", { page: h.page + 1 }))}
            onKeyDown={(e) => {
              if (parent && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
                e.preventDefault();
                if ((e.key === "ArrowRight") !== open) toggle(k);
              }
            }}
          >
            <span
              className="kdxp-twisty"
              data-open={open || undefined}
              onClick={(e) => {
                if (!parent) return;
                e.stopPropagation();
                toggle(k, e.altKey);
              }}
            >
              {parent && <Glyph name="chevronRight" size={9} />}
            </span>
            <span className="kdxp-grow" style={{ fontWeight: h.level <= 0 ? 600 : 400 }}>
              {h.text}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Pages({ editor }: { editor: EditorController }) {
  const pages = useEditorState((s) => s.pages);
  const caretPage = useEditorState((s) => s.selection.caret?.page ?? 0);
  return (
    <div className="kdxp-thumbs" role="listbox" aria-label="Pages">
      {pages.map((p, i) => (
        <button key={i} type="button" role="option" className="kdxp-thumb" aria-current={i === caretPage || undefined} aria-selected={i === caretPage} onClick={() => void engine(editor, "edit.goto", { page: i + 1 }).catch(() => {})}>
          <Thumb editor={editor} page={i} w={p.w} h={p.h} />
          <span>{i + 1}</span>
        </button>
      ))}
    </div>
  );
}

/** A page thumbnail from the host (`render.thumb`, straight RGBA), redrawn when the page changes. */
export function Thumb({ editor, page, w, h, max = 120 }: { editor: EditorController; page: number; w: number; h: number; max?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rev = useEditorState((s) => s.pageRevs[page] ?? 0);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let live = true;
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    const t = setTimeout(async () => {
      try {
        const { result, binary } = await editor.client.call("render.thumb", { doc: editor.state.doc, page, maxW: Math.round(max * dpr), maxH: Math.round(((max * h) / w) * dpr) });
        const el = canvas.current;
        if (!live || !el || !binary) return;
        el.width = result.w;
        el.height = result.h;
        const ctx = el.getContext("2d");
        ctx?.putImageData(new ImageData(new Uint8ClampedArray(binary.slice(0, result.w * result.h * 4)), result.w, result.h), 0, 0);
      } catch {
        /* keep the blank page */
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [editor, page, rev, seen, max, w, h]);
  return <canvas ref={canvas} style={{ aspectRatio: `${w} / ${h}` }} aria-hidden="true" />;
}

function Results({ editor, query, hits }: { editor: EditorController; query: string; hits: { count: number; items: Hit[] } | null }) {
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => setActive(null), [hits]);
  // The match selected in the document (Enter, Find Next, a click on a row) is the current row.
  const current = useEditorState((s) => s.highlights?.current ?? null);
  useEffect(() => {
    if (current != null) setActive(current);
  }, [current]);
  if (!query) return <Placeholder>Search for text, or use the search box's arrow keys to step through matches.</Placeholder>;
  if (!hits) return <Placeholder>Searching…</Placeholder>;
  if (!hits.count) return <Placeholder>{`No results for “${query}”.`}</Placeholder>;
  return (
    <div role="listbox" aria-label="Results">
      <p className="kdxp-placeholder" style={{ margin: "2px 6px 8px" }}>
        {hits.count === 1 ? "1 result" : `${hits.count.toLocaleString()} results`}
      </p>
      {hits.items.slice(0, 500).map((hit, i) => (
        <button
          key={i}
          type="button"
          role="option"
          aria-selected={active === i}
          className="kdxp-row"
          onClick={() => {
            setActive(i);
            void engine(editor, "select.range", { anchor: hit.start, focus: hit.end }).catch(() => {});
          }}
        >
          <span className="kdxp-grow" style={{ whiteSpace: "normal" }}>
            {hit.text != null ? (
              <>
                {hit.before}
                <mark className="kdxp-mark">{hit.text}</mark>
                {hit.after}
              </>
            ) : (
              `Match ${i + 1}`
            )}
          </span>
          {hit.page != null && <small>p. {hit.page + 1}</small>}
        </button>
      ))}
    </div>
  );
}

pane({ id: "navigation", title: "Navigation", side: "left", width: 260, toggle: "view.navigationPane", component: Navigation });
onEditor((editor) =>
  editor.onUiRequest((r) => {
    if (r.focus !== "navSearch") return false;
    editor.togglePane("navigation", true);
    requestNavSearch();
    return true;
  }),
);
