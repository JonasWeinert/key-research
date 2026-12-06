import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// Every highlight in the library in one place: filter by colour (each colour can be given a
// meaning, like "Method" or "Disagree"), kind, tag and words, grouped by source or newest first.
// They come from annotation.query (R8; tags on the annotation or linked to it) and export with
// citations through annotation.export (highlights-export.tsx). Highlights drag onto canvases and
// into notes (where they arrive as quotes with citations).
import { AnnotationText } from "../../../apps/key-office/apps/key/src/renderer/annotation-text";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { highlightPage, openItemAt, type Highlight } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { setItemDrag } from "./item-links";
import { itemAttrs, selectItems } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { DraggedItem } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { currentTheme, highlightColor } from "../../../apps/key-office/apps/key/src/renderer/content-colors";
import { changePalette, colorRgb, loadPalette, paletteEntry, paletteLabel, recolor, usePalette } from "../../../apps/key-office/apps/key/src/renderer/annotations/palette";
import "./highlights-page.css";
import { EmptyState as Guide } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { HighlightsExport } from "./highlights-export";

interface Row extends Highlight {
  sourceId: string;
  sourceTitle: string;
  page?: number;
  at: number;
}

/** What each kind is called in the filter. */
const KIND_NAMES: Record<string, string> = { highlight: "Highlight", underline: "Underline", strike: "Strikethrough", region: "Area", ink: "Drawing" };
const kindOf = (r: Row) => r.kind ?? "highlight";

const COLOR_NAMES: Record<string, string> = { yellow: "Yellow", orange: "Orange", green: "Green", blue: "Blue", pink: "Pink", red: "Red", purple: "Purple" };

/**
 * What each colour means in this workspace: its palette entry's meaning (R4). Names given here
 * before the palette (kept on this Mac) are moved into it once.
 */
export function useColorLabels(workspaceId: string) {
  const { entries } = usePalette(workspaceId);
  const key = `key.highlight.labels.${workspaceId}`;
  useEffect(() => {
    let legacy: Record<string, string> = {};
    try {
      legacy = JSON.parse(localStorage.getItem(key) || "{}") as Record<string, string>;
    } catch {
      return;
    }
    if (!Object.keys(legacy).length) return;
    void loadPalette(workspaceId)
      .then(() => {
        const moves = Object.entries(legacy)
          .map(([color, label]) => ({ entry: paletteEntry(color), label: label.trim() }))
          .filter((m) => m.entry && m.label && !m.entry.meaning);
        return moves.length ? changePalette(workspaceId, { set: moves.map((m) => ({ id: m.entry!.id, meaning: m.label })) }) : undefined;
      })
      .then(() => localStorage.removeItem(key))
      .catch(() => undefined);
  }, [key, workspaceId]);
  const labels: Record<string, string> = Object.fromEntries(entries.filter((e) => e.meaning).map((e) => [e.id, e.meaning!]));
  const rename = (color: string, label: string) => {
    const id = paletteEntry(color)?.id;
    if (id && label.trim() !== (paletteEntry(color)?.meaning ?? "")) void changePalette(workspaceId, { set: [{ id, meaning: label.trim() }] }).catch(() => undefined);
  };
  return { labels: { ...labels, ...(labels.orange ? { yellow: labels.orange } : {}) } as Record<string, string>, rename };
}

/** Every annotation in the workspace with words or a comment (not bookmarks), newest first. */
async function loadAll(workspaceId: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; offset < 50000; ) {
    const page = await libraryAction("annotation.query", { workspaceId, limit: 2000, offset });
    for (const { sourceId, sourceTitle, page: at, annotation: h } of page.items) {
      if ((h.text || h.comment) && h.kind !== "bookmark") rows.push({ ...h, sourceId, sourceTitle, page: at ?? highlightPage(h), at: Date.parse(String(h.updatedAt ?? h.createdAt ?? "")) || 0 });
    }
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) break;
  }
  return rows;
}

/** The ids of the annotations carrying any of `tags` (on them, or linked to them). */
async function taggedIds(workspaceId: string, tags: string[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let offset = 0; offset < 50000; ) {
    const page = await libraryAction("annotation.query", { workspaceId, tags, limit: 2000, offset });
    page.items.forEach((f) => ids.add(f.annotation.id));
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) break;
  }
  return ids;
}

export default function HighlightsPage({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const [rows, setRows] = useState<Row[]>();
  const [query, setQuery] = useState("");
  const [colors, setColors] = useState<Set<string>>(new Set());
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [tags, setTags] = useState<string[]>([]);
  const [tagNames, setTagNames] = useState<string[]>();
  const [tagged, setTagged] = useState<Set<string> | null>(null);
  const [notice, setNotice] = useState("");
  const [grouped, setGrouped] = useState(() => localStorage.getItem("key.highlights.grouped") !== "false");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [naming, setNaming] = useState(false);
  const anchor = useRef<string>(undefined);
  const { labels, rename } = useColorLabels(workspaceId);
  const theme = currentTheme();
  useEffect(() => {
    let current = true;
    const load = () =>
      void loadAll(workspaceId)
        .then((found) => current && setRows(found))
        .catch((e) => current && (setRows([]), setNotice(`Could not read the highlights: ${String(e).replace(/^Error: /, "")}`)));
    load();
    const stop = bridge().on("annotations-changed", load);
    return () => {
      current = false;
      stop();
    };
  }, [invoke, workspaceId]);
  useEffect(() => localStorage.setItem("key.highlights.grouped", String(grouped)), [grouped]);
  // Tags filter through annotation.query: a tag on the annotation, or a link from it to the tag.
  useEffect(() => {
    if (!tags.length) return setTagged(null);
    let current = true;
    void taggedIds(workspaceId, tags)
      .then((ids) => current && setTagged(ids))
      .catch(() => current && setTagged(new Set()));
    return () => {
      current = false;
    };
  }, [workspaceId, tags.join("\n"), rows]);
  const loadTagNames = () => {
    if (tagNames) return;
    void libraryAction("library.tag.list", { workspaceId })
      .then((index) => setTagNames(index.tags.map((t) => t.name).sort((a, b) => a.localeCompare(b))))
      .catch(() => setTagNames([]));
  };
  const present = useMemo(() => [...new Set((rows ?? []).map((r) => r.color ?? "yellow"))], [rows]);
  const presentKinds = useMemo(() => [...new Set((rows ?? []).map(kindOf))], [rows]);
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (rows ?? [])
        .filter((r) => !colors.size || colors.has(r.color ?? "yellow"))
        .filter((r) => !kinds.size || kinds.has(kindOf(r)))
        .filter((r) => !tagged || tagged.has(r.id))
        .filter((r) => !q || `${r.text ?? ""} ${r.comment ?? ""} ${r.sourceTitle}`.toLowerCase().includes(q))
        .sort((a, b) => b.at - a.at),
    [rows, colors, kinds, tagged, q],
  );
  const item = (r: Row): DraggedItem => ({ kind: "source", id: r.sourceId, anchor: `highlight:${r.id}`, title: r.text || r.comment || "Highlight", detail: r.sourceTitle, color: r.color });
  const chosen = shown.filter((r) => selected.has(r.id));
  useEffect(() => {
    if (chosen.length) selectItems(chosen.map(item));
  }, [[...selected].join(",")]);
  const pick = (r: Row, e: React.MouseEvent) => {
    if (e.shiftKey && anchor.current) {
      const ids = shown.map((x) => x.id);
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(r.id)].sort((x, y) => x - y);
      setSelected(new Set(ids.slice(a, b + 1)));
      return;
    }
    anchor.current = r.id;
    setSelected((now) => (e.metaKey ? new Set(now.has(r.id) ? [...now].filter((id) => id !== r.id) : [...now, r.id]) : new Set([r.id])));
  };
  const groups = grouped
    ? [
        ...shown
          .reduce((map, r) => map.set(r.sourceId, [...(map.get(r.sourceId) ?? []), r]), new Map<string, Row[]>())
          .values(),
      ]
    : [shown];
  const label = (color: string) => labels[color] || paletteEntry(color)?.name || COLOR_NAMES[color] || color;
  const { entries: palette } = usePalette(workspaceId);
  const [recolouring, setRecolouring] = useState(false);
  const recolourTo = async (to: string) => {
    setRecolouring(true);
    try {
      await recolor(workspaceId, to, { ids: chosen.map((r) => r.id) });
      setRows(await loadAll(workspaceId));
    } finally {
      setRecolouring(false);
    }
  };
  return (
    <section className="kx-highlights">
      <header className="kx-highlights-head">
        <div className="kx-highlights-headline">
        <div className="kx-highlights-title">
          <h1>Highlights</h1>
          <span className="kx-highlights-count">{rows ? `${shown.length} of ${rows.length}` : "Loading…"}</span>
        </div>
        <div className="kx-highlights-tools">
          <label className="kx-highlights-search">
            <Icon name="search" size={13} />
            <input value={query} placeholder="Filter by words or source" aria-label="Filter highlights" onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="kx-highlights-toggle" aria-pressed={grouped} onClick={() => setGrouped(!grouped)}>
            {grouped ? "By source" : "Newest first"}
          </button>
          <HighlightsExport workspaceId={workspaceId} ids={(chosen.length ? chosen : shown).map((r) => r.id)} onError={setNotice} />
        </div>
        </div>
        <div className="kx-highlights-colors" role="group" aria-label="Colours">
          {present.map((color) => (
            <span key={color} className="kx-highlights-color" style={{ "--kx-hl-chip": highlightColor(color, theme) } as CSSProperties}>
              {naming ? (
                <input defaultValue={labels[color] ?? ""} placeholder={COLOR_NAMES[color] ?? color} aria-label={`Meaning of ${color}`} onBlur={(e) => rename(color, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              ) : (
                <button aria-pressed={colors.has(color)} onClick={() => setColors((now) => new Set(now.has(color) ? [...now].filter((c) => c !== color) : [...now, color]))}>
                  {label(color)}
                  <small>{(rows ?? []).filter((r) => (r.color ?? "yellow") === color).length}</small>
                </button>
              )}
            </span>
          ))}
          {present.length > 0 && (
            <button className="kx-highlights-name" onClick={() => setNaming(!naming)}>
              {naming ? "Done" : "Name colours…"}
            </button>
          )}
        </div>
        {(presentKinds.length > 1 || (rows?.length ?? 0) > 0) && (
          <div className="kx-highlights-colors kx-highlights-filters" role="group" aria-label="Kinds and tags">
            {presentKinds.length > 1 &&
              presentKinds.map((kind) => (
                <span key={kind} className="kx-highlights-color">
                  <button aria-pressed={kinds.has(kind)} onClick={() => setKinds((now) => new Set(now.has(kind) ? [...now].filter((k) => k !== kind) : [...now, kind]))}>
                    {KIND_NAMES[kind] ?? kind}
                    <small>{(rows ?? []).filter((r) => kindOf(r) === kind).length}</small>
                  </button>
                </span>
              ))}
            {tags.map((tag) => (
              <span key={tag} className="kx-highlights-color kx-highlights-tag-chip">
                <button aria-pressed onClick={() => setTags((now) => now.filter((t) => t !== tag))} aria-label={`Stop filtering by the tag ${tag}`} title="Stop filtering by this tag">
                  #{tag}
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
            <select
              className="kx-highlights-tag-pick"
              aria-label="Filter by tag"
              value=""
              onFocus={loadTagNames}
              onPointerDown={loadTagNames}
              onChange={(e) => e.target.value && setTags((now) => (now.includes(e.target.value) ? now : [...now, e.target.value]))}
            >
              <option value="">{tags.length ? "Another tag…" : "Tag…"}</option>
              {(tagNames ?? []).filter((t) => !tags.includes(t)).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        )}
        {notice && (
          <p className="kx-highlights-notice" role="alert">
            {notice}
          </p>
        )}
        {chosen.length > 0 && (
          <div className="kx-highlights-recolor" role="group" aria-label="Recolour the selected highlights">
            <span>Recolour {chosen.length === 1 ? "1 highlight" : `${chosen.length} highlights`}</span>
            {palette.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="kx-highlights-recolor-swatch"
                style={{ "--kx-hl-chip": `rgb(${colorRgb(entry.id)})` } as CSSProperties}
                aria-label={`Recolour to ${paletteLabel(entry)}`}
                title={paletteLabel(entry)}
                disabled={recolouring}
                onClick={() => void recolourTo(entry.id)}
              />
            ))}
          </div>
        )}
      </header>
      {rows && !rows.length && <Guide help="empty.highlights" icon="highlight" />}
      <div className="kx-highlights-list" role="listbox" aria-multiselectable tabIndex={0}>
        {groups.map((list) => (
          <div key={grouped ? list[0]?.sourceId : "all"} className="kx-highlights-group">
            {grouped && list[0] && (
              <button className="kx-highlights-source" {...itemAttrs({ kind: "source", id: list[0].sourceId, title: list[0].sourceTitle })} onClick={(e) => openItemAt({ kind: "source", id: list[0].sourceId }, e.altKey ? "split" : "tab", list[0].sourceTitle)}>
                <Icon name="doc" size={13} />
                <span>{list[0].sourceTitle || "Untitled"}</span>
                <small>{list.length}</small>
              </button>
            )}
            {list.map((r) => (
              <article
                key={r.id}
                role="option"
                aria-selected={selected.has(r.id)}
                className="kx-highlights-row"
                style={{ "--kx-hl-chip": highlightColor(r.color, theme) } as CSSProperties}
                {...itemAttrs(item(r))}
                draggable
                onDragStart={(e) => setItemDrag(e.dataTransfer, selected.has(r.id) ? chosen.map(item) : [item(r)])}
                onMouseDown={(e) => pick(r, e)}
                onDoubleClick={(e) => openItemAt(item(r), e.altKey ? "split" : "tab")}
              >
                <AnnotationText text={r.text} comment={r.comment} color="var(--kx-hl-chip)" />
                <footer>
                  <span className="kx-highlights-tag">{label(r.color ?? "yellow")}</span>
                  {!grouped && <span>{r.sourceTitle}</span>}
                  {r.page !== undefined && <span>p. {r.page + 1}</span>}
                </footer>
              </article>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
