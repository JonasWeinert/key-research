// S8: Search all workspaces. The search window and the search tab search this workspace (as
// always) or every workspace (`library.find.all`, run in main: main/workspaces.ts `findAll`).
// The choice is remembered for this window while it is open, by both. A hit from another
// workspace shows that workspace's name and opens in its own window (its TabRef, F9), which
// comes forward or opens.
import { useEffect, useState } from "react";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { announce } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { TabRef } from "../../../apps/key-office/apps/key/src/shared/tab-ref";
import type { Found } from "./unified-search";
import "./search-scope.css";

export type SearchScope = "workspace" | "all";
export const SCOPE_LABEL: Record<SearchScope, string> = { workspace: "This workspace", all: "All workspaces" };
const SCOPE_KEY = "key.search.scope";
const listeners = new Set<(scope: SearchScope) => void>();

/** The scope this window last chose; this workspace until it chooses. */
export function readScope(): SearchScope {
  try {
    return sessionStorage.getItem(SCOPE_KEY) === "all" ? "all" : "workspace";
  } catch {
    return "workspace";
  }
}
export function writeScope(scope: SearchScope) {
  try {
    sessionStorage.setItem(SCOPE_KEY, scope);
  } catch {}
  listeners.forEach((listener) => listener(scope));
}

/** The window's search scope, shared by the search window and the search tab. */
export function useSearchScope(): [SearchScope, (scope: SearchScope) => void] {
  const [scope, setScope] = useState<SearchScope>(readScope);
  useEffect(() => {
    listeners.add(setScope);
    return () => void listeners.delete(setScope);
  }, []);
  return [scope, (next) => {
    writeScope(next);
    announce(next === "all" ? "Searching all workspaces" : "Searching this workspace");
  }];
}

/** Whether there is more than one workspace to search (the toggle shows only then). */
export function useSeveralWorkspaces(): boolean {
  const [several, setSeveral] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve()
      .then(() => bridge().workspaces())
      .then((list) => live && setSeveral(Array.isArray(list) && list.length > 1))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return several;
}

/** This workspace | All workspaces. */
export function ScopeToggle({ scope, onScope }: { scope: SearchScope; onScope: (scope: SearchScope) => void }) {
  return (
    <div className="kx-segmented kx-search-scope" role="group" aria-label="Search in">
      {(["workspace", "all"] as const).map((id) => (
        <button key={id} type="button" aria-pressed={scope === id} onMouseDown={(e) => e.preventDefault()} onClick={() => onScope(id)}>
          {SCOPE_LABEL[id]}
        </button>
      ))}
    </div>
  );
}

/** A hit's workspace, beside its title, when it is not this one. */
export function WorkspaceTag({ name }: { name?: string }) {
  return name ? <span className="kx-found-workspace">{name}</span> : null;
}

/** The workspace a hit belongs to when that is not `workspaceId`. */
export function foreignWorkspace(found: Pick<Found, "workspaceId" | "workspaceName">, workspaceId: string): string | undefined {
  return found.workspaceId && found.workspaceId !== workspaceId ? (found.workspaceName || "Another workspace") : undefined;
}

/** A hit as the tab that shows it (F9's TabRef): its item's page, in its own workspace. */
export function foundTabRef(found: Found, workspaceId: string): TabRef {
  const title = found.title || "Untitled";
  const at = { type: "content" as const, workspaceId, title };
  switch (found.kind) {
    case "note":
      return { ...at, section: "note", noteId: found.id };
    case "canvas":
      return { ...at, section: "canvas", canvasId: found.id };
    case "record":
      return { ...at, section: "record", recordId: found.id };
    case "file":
      return { ...at, section: "file", fileId: found.id };
    case "person":
    case "venue":
    case "topic":
    case "tag":
      return { ...at, section: found.kind, entityId: found.id };
    default:
      return { ...at, section: "source", sourceId: found.id };
  }
}

/** Opens a hit from another workspace in that workspace's window. False for this workspace's
 *  hits, which open as they always have. */
export function openElsewhere(found: Found, workspaceId: string): boolean {
  if (!found.workspaceId || found.workspaceId === workspaceId) return false;
  void shellUi.openRef(foundTabRef(found, found.workspaceId)).catch((error) => toast(`Couldn't open it in ${found.workspaceName || "its workspace"}: ${error instanceof Error ? error.message : String(error)}`));
  return true;
}

/** Which workspaces a search across all of them left out, as one line; none when all answered. */
export function leftOut(workspaces: { workspaceName: string; ok: boolean; timedOut?: boolean }[] | undefined): string | undefined {
  const missed = (workspaces ?? []).filter((w) => !w.ok);
  if (!missed.length) return undefined;
  const names = missed.map((w) => w.workspaceName).join(", ");
  return missed.every((w) => w.timedOut) ? `Not searched, took too long: ${names}` : `Not searched: ${names}`;
}

/** Says how many results a search across all workspaces found, once it has settled. */
export function useAnnounceResults(scope: SearchScope, searching: boolean, pending: boolean, count: number, workspaces: number) {
  useEffect(() => {
    if (scope !== "all" || !searching || pending) return;
    const timer = setTimeout(() => announce(count ? `${count} ${count === 1 ? "result" : "results"} in ${workspaces} ${workspaces === 1 ? "workspace" : "workspaces"}` : "Nothing matches in any workspace"), 300);
    return () => clearTimeout(timer);
  }, [scope, searching, pending, count, workspaces]);
}
