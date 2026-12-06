// "Linked from": the notes and canvases that point at an item, one row per linking item
// with the sentence it was mentioned in. For a source it says where it is cited: how often
// each note cites, quotes or mentions it (the host counts them). Reloads whenever a save
// rewrites links.
import { List, ListRow, SectionHeader } from "@key/design-system";
import { useCallback, useEffect, useState } from "react";
import { libraryAction } from "./actions-library";
import { Icon, type IconName } from "./icons";
import type { ItemLink, Link } from "../../../../../../plugins/org.key.library/ui/item-links";
import { openItemAt } from "./item-actions";
import { bridge as libraryBridge, type Invoke } from "./library-api";
import "./linked-from.css";
import { linkPlacement } from "./link-contexts";

const KIND_ICON: Record<string, IconName> = { note: "note", canvas: "canvas", source: "doc", record: "doc", file: "file", person: "person", venue: "journal", topic: "topic" };

interface Group {
  key: string;
  from: Link["from"];
  via?: Link["via"];
  links: Link[];
}

/** Several mentions in one note make one row. */
export function groupBacklinks(links: Link[]): Group[] {
  const groups = new Map<string, Group>();
  for (const link of links) {
    const key = JSON.stringify([link.from.kind, link.from.id, link.from.anchor ?? "", link.via?.id ?? ""]);
    const group = groups.get(key) ?? { key, from: link.from, via: link.via, links: [] };
    group.links.push(link);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface CitedIn {
  kind: string;
  id: string;
  citations: number;
  quotes: number;
  mentions: number;
}

/** "2 citations · 1 quote" */
export function usesLabel(use: CitedIn | undefined) {
  if (!use) return "";
  const part = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");
  return [part(use.citations, "citation"), part(use.quotes, "quote"), part(use.mentions, "mention")].filter(Boolean).join(" · ");
}

export default function LinkedFrom({ invoke, workspaceId, item }: { invoke: Invoke; workspaceId: string; item: ItemLink }) {
  const [links, setLinks] = useState<Link[]>();
  const [uses, setUses] = useState<Map<string, CitedIn>>(new Map());
  const load = useCallback(() => {
    if (item.kind === "source")
      void libraryAction("library.cite.citedIn", { workspaceId, id: item.id })
        .then((found) => setUses(new Map(found.items.map((u) => [`${u.kind}:${u.id}`, u]))))
        .catch(() => setUses(new Map()));
    return libraryAction("link.get", { workspaceId, kind: item.kind, id: item.id })
      .then((found) => setLinks(found.backlinks))
      .catch(() => setLinks([]));
  }, [invoke, workspaceId, item.kind, item.id]);
  useEffect(() => {
    void load();
    return libraryBridge().on("links-changed", (p) => (p as { workspaceId?: string })?.workspaceId === workspaceId && void load());
  }, [load, workspaceId]);

  if (!links?.length) return null;
  const groups = groupBacklinks(links);
  const cited = item.kind === "source" && groups.some((g) => (uses.get(`${g.from.kind}:${g.from.id}`)?.citations ?? 0) > 0);
  const heading = cited ? "Cited in" : "Linked from";
  return (
    <section className="kx-page-section kx-linked-from" aria-label={heading}>
      <SectionHeader className="kx-linked-from-header" title={heading} count={groups.length} />
      <List as="ul">
        {groups.map(({ key, from, via, links }) => {
          const first = links.find((l) => l.context) ?? links[0];
          const places = [...new Set(links.map((l) => l.to.anchorLabel).filter(Boolean))];
          const detail = (first.context || places.length > 0) && (
            <>
              {first.context && <span className="kx-linked-from-context">{first.context}</span>}
              {places.length > 0 && <span className="kx-linked-from-place">{places.join(" · ")}</span>}
            </>
          );
          return (
            <li key={key}>
              <ListRow
                as="button"
                className="kx-linked-from-row"
                data-kind={from.kind}
                align="top"
                leading={<Icon name={KIND_ICON[from.kind] ?? "doc"} size={13} />}
                detail={detail || undefined}
                onClick={() => openItemAt({ kind: from.kind, id: from.id, anchor: from.anchor }, linkPlacement("backlinks"), from.title, workspaceId, invoke)}
              >
                <span className="kx-linked-from-title">
                  {from.title}{from.anchorLabel && <span className="kx-linked-from-via"> · {from.anchorLabel}</span>}
                  {via && <span className="kx-linked-from-via"> · on {via.title}</span>}
                  {uses.has(`${from.kind}:${from.id}`) && !via ? (
                    <span className="kx-linked-from-via"> · {usesLabel(uses.get(`${from.kind}:${from.id}`))}</span>
                  ) : (
                    links.length > 1 && <span className="kx-linked-from-via"> · {links.length} mentions</span>
                  )}
                </span>
              </ListRow>
            </li>
          );
        })}
      </List>
    </section>
  );
}
