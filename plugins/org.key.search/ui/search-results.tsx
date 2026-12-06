// A search result as one item and the places it matched: the search tab's rows, and the
// compact rows of the note's library panel. What a click does is up to the caller.
import type { DragEvent, MouseEvent, ReactNode } from "react";
import { kindOf, type FindKind } from "./global-search";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { SourceIcon } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { itemAttrs } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { Highlight, Snippet } from "./search-highlight";
import { foundIcon, foundSiteIcon } from "./search-sections";
import type { Found } from "./unified-search";
import { WorkspaceTag } from "./search-scope";

export const KIND_ONE: Record<FindKind, string> = { source: "Source", note: "Note", record: "Page", canvas: "Canvas", highlight: "Highlight" };

/** The results of one item in one section: the item, and each place it matched. */
export interface ItemGroup {
  key: string;
  item: Found;
  matches: Found[];
}

/** Results by item, like the library's search: a source once, its passages beneath it. */
export function byItem(entries: Found[]): ItemGroup[] {
  const groups = new Map<string, ItemGroup>();
  for (const entry of entries) {
    // A highlight is an item of its own; a page of a document belongs to the document.
    const own = entry.anchor?.startsWith("highlight:") ? `${entry.kind}:${entry.id}:${entry.anchor}` : `${entry.kind}:${entry.id}`;
    // Searching all workspaces (S8), the same id in two workspaces is two items.
    const key = entry.workspaceId ? `${entry.workspaceId}:${own}` : own;
    const group = groups.get(key) ?? { key, item: { ...entry, anchor: entry.anchor?.startsWith("highlight:") ? entry.anchor : undefined, snippet: undefined, where: undefined }, matches: [] };
    if (shownMatch(entry)) group.matches.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** A match worth a line under its item: one with text, or one that leads somewhere inside the
 *  item ("p. 4"). A note found by its title alone comes back as "Note" with no text: nothing. */
export function shownMatch(entry: Found): boolean {
  if (entry.snippet?.trim()) return true;
  return !!entry.where?.trim() && !!entry.anchor && entry.where !== KIND_ONE[kindOf(entry)];
}

/** One item found: its kind's icon, its title, its byline and each passage that matched.
 *  `compact` is the narrow panel's row: one line of title, one of byline, at most two passages. */
export function FoundHit({
  group,
  index,
  selected,
  onActive,
  onPick,
  titleHint,
  byline,
  compact,
  actions,
  onDragStart,
  onMatchDragStart,
  id,
  pattern,
  workspace,
  setSize,
}: {
  group: ItemGroup;
  index: number;
  selected: boolean;
  onActive: (index: number) => void;
  /** The item (its title) or one of its matches was clicked. */
  onPick: (entry: Found, event: MouseEvent) => void;
  titleHint?: string;
  /** Overrides the item's own byline (authors · year). */
  byline?: string;
  compact?: boolean;
  /** Shown at the row's end (the panel's "open in a tab"). */
  actions?: ReactNode;
  onDragStart?: (event: DragEvent) => void;
  onMatchDragStart?: (match: Found, event: DragEvent) => void;
  id?: string;
  /** The query's words (and filter values), marked in the title and byline as in passages. */
  pattern?: RegExp;
  /** S8: the workspace it was found in, when that is not this one. */
  workspace?: string;
  /** X1: in a virtual list, how many hits there are (the hit says where it is among them). */
  setSize?: number;
}) {
  const { item } = group;
  const kind = kindOf(item);
  const meta = byline ?? item.byline;
  const matches = compact ? group.matches.slice(0, 2) : group.matches;
  return (
    <article
      id={id}
      role="option"
      aria-selected={selected}
      {...(setSize !== undefined ? { "aria-setsize": setSize, "aria-posinset": index + 1 } : {})}
      data-index={index}
      className={`kx-hit kx-found-hit${compact ? " kx-found-hit--compact" : ""}`}
      {...itemAttrs(item)}
      draggable={onDragStart ? true : undefined}
      onDragStart={onDragStart}
      onMouseMove={() => !selected && onActive(index)}
    >
      <SourceIcon source={{ kind: item.sourceKind ?? kind, siteIcon: foundSiteIcon(item) }} size={compact ? 14 : 15} typeIcon={<Icon name={foundIcon(item)} size={compact ? 14 : 15} data-color={item.color} />} />
      <div className="kx-hit-body">
        <button type="button" className="kx-found-open" title={titleHint} tabIndex={compact ? -1 : undefined} onClick={(e) => onPick(item, e)}>
          <strong className="kx-hit-title">
            <Highlight text={item.title} pattern={pattern} />
          </strong>
          {workspace && <WorkspaceTag name={workspace} />}
          {!compact && <span className="kx-found-kind">{KIND_ONE[kind]}</span>}
        </button>
        {meta && (
          <span className="kx-hit-meta">
            <Highlight text={meta} pattern={pattern} />
          </span>
        )}
        {matches.length > 0 && (
          <ul className="kx-hit-matches">
            {matches.map((match, i) => (
              <li key={`${match.anchor ?? ""}:${match.passageId ?? i}`}>
                <button
                  type="button"
                  className="kx-passage"
                  data-related={match.group === "meaning"}
                  tabIndex={compact ? -1 : undefined}
                  draggable={onMatchDragStart ? true : undefined}
                  onDragStart={onMatchDragStart && ((e) => (e.stopPropagation(), onMatchDragStart(match, e)))}
                  onClick={(e) => onPick(match, e)}
                >
                  {match.where && <span className="kx-match-where">{match.where}</span>}
                  {match.snippet && (
                    <span className="kx-match-text">
                      <Snippet snippet={match.snippet} pattern={pattern} />
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {actions}
    </article>
  );
}
