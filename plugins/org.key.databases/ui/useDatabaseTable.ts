import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { DatabaseClient, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { columnViewState } from "./database-column-model";
import { applyViewPatch, collapsedGroups, viewSpec } from "./database-view-spec";
import type { DatabaseViewHandle } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import type { DatabaseViewState } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

interface Options {
  databaseId: string;
  workspaceId: string;
  invoke: Invoke;
  on: (event: string, callback: (value: unknown) => void) => () => void;
  focused: boolean;
  visible?: boolean;
  reportError: (message?: string) => void;
}

/** Own the host-backed table's view, selection and bounded paging state. */
export function useDatabaseTable({ databaseId, workspaceId, invoke, on, focused, visible = true, reportError }: Options) {
  const [client, setClient] = useState<DatabaseClient>();
  const [, redraw] = useState(0);
  const [selected, setSelected] = useState<Map<string, number>>(new Map());
  const [savedView, setSavedView] = useState<Record<string, unknown>>();
  const [viewId, setViewId] = useState<string>();
  const [operators, setOperators] = useState<Record<string, string[]>>({});
  const [search, setSearch] = useState("");
  const [revealAll, setRevealAll] = useState(false);
  const viewRef = useRef<Record<string, unknown> | undefined>(undefined);
  const viewWrites = useRef(0);
  const selectionAnchor = useRef<{ id: string; index: number } | undefined>(undefined);
  const selectionTokens = useRef(new Map<string, ReturnType<DatabaseClient["watchToken"]>>());
  const selectionRequest = useRef(0);
  const view = useRef<DatabaseViewHandle>(null);
  useEffect(() => {
    let active = true;
    const next = new DatabaseClient(databaseCommands(workspaceId), workspaceId, databaseId, on);
    next.setSuspended(!visible);
    setClient(next);
    const off = next.subscribe(() => redraw((n) => n + 1));
    if (visible) void next.open().catch((error) => {
      if (active && !next.isSuspended) {
        next.error = error;
        redraw((n) => n + 1);
      }
    });
    return () => {
      active = false;
      off();
      next.dispose();
    };
  }, [invoke, workspaceId, databaseId, on]);
  useEffect(() => {
    client?.setSuspended(!visible);
    if (!visible) {
      setSelected(new Map());
      selectionAnchor.current = undefined;
      for (const token of selectionTokens.current.values()) client?.unwatchToken(token);
      selectionTokens.current.clear();
      selectionRequest.current++;
    }
  }, [client, visible]);
  useEffect(() => {
    client?.setPriority(focused ? "foreground" : "visible");
  }, [client, focused]);
  useEffect(() => {
    if (viewWrites.current) return;
    const views = client?.schema?.views ?? [];
    const selected = views.find((item) => item.id === viewId) ?? views[0];
    if (selected) {
      viewRef.current = selected;
      setSavedView(selected);
      if (selected.id !== viewId) setViewId(String(selected.id));
    }
  }, [client?.schema, viewId]);
  useEffect(() => {
    if (!client?.schema) return;
    let active = true;
    const types = [...new Set(client.schema.columns.map((column) => column.type))];
    void databaseCommands(workspaceId).operators(types).then((value) => {
      if (active) setOperators(value);
    }).catch(() => {
      if (active) reportError();
    });
    return () => {
      active = false;
    };
  }, [client?.schema, invoke, workspaceId]);
  useEffect(() => {
    if (client?.error != null) toast("Could not load the database. Try again.");
  }, [client?.error]);
  const total = client?.rowCount;
  const commands = databaseCommands(workspaceId);
  const viewState = columnViewState(savedView);
  const spec = revealAll ? {} : viewSpec(savedView, search);
  const specKey = JSON.stringify(spec);
  const collapsed = useMemo(() => collapsedGroups(savedView, spec.group), [savedView, spec.group]);
  const replaceSelection = (next: Map<string, number>) => {
    if (client) {
      for (const [id, token] of selectionTokens.current) {
        if (!next.has(id)) {
          client.unwatchToken(token);
          selectionTokens.current.delete(id);
        }
      }
      for (const [id, index] of next) {
        const watched = selectionTokens.current.get(id);
        if (!watched?.token) {
          if (watched) client.unwatchToken(watched);
          selectionTokens.current.set(id, client.watchToken(index));
        }
      }
    }
    setSelected(next);
  };
  useEffect(() => {
    if (!client?.schema || (!savedView && client.schema.views.length)) return;
    if (["board", "calendar", "timeline"].includes(String(savedView?.layout))) { client.setViewportRanges(spec, [], focused ? "foreground" : "visible"); return; }
    client.setViewport(spec, 0, 40, focused ? "foreground" : "visible");
    view.current?.scrollToIndex(0);
    replaceSelection(new Map());
    selectionAnchor.current = undefined;
    selectionRequest.current++;
    // specKey captures the host view definition; changing it restarts at its first window.
  }, [client, !!client?.schema, client?.schema?.views.length, specKey, savedView?.id, savedView?.layout]);
  const saveView = (next: Record<string, unknown>) => {
    if (!client) return;
    viewRef.current = next;
    setSavedView(next);
    viewWrites.current++;
    void client.apply([{ type: "updateView", view: next }]).catch(() => reportError()).finally(() => {
      viewWrites.current--;
      if (!viewWrites.current) void client.open().catch(() => reportError());
    });
  };
  const updateView = (patch: Partial<DatabaseViewState>) => {
    setRevealAll(false);
    if (viewRef.current) saveView(applyViewPatch(viewRef.current, patch));
  };
  const selectRange = (start: number, end: number, all = false) => {
    if (!client) return;
    const request = ++selectionRequest.current;
    const firstRef = client.watchToken(start), lastRef = client.watchToken(end);
    void (async () => {
      try {
        if (client.hasPending) await client.whenSettled();
        if (request !== selectionRequest.current) return;
        const first = all ? 0 : firstRef.token && client.indexOfToken(firstRef.token);
        const last = all ? (client.rowCount ?? 0) - 1 : lastRef.token && client.indexOfToken(lastRef.token);
        if (first === undefined || last === undefined || last < 0) {
          replaceSelection(new Map());
          return;
        }
        const offset = Math.min(first, last), count = Math.abs(last - first) + 1;
        const revision = client.revision;
        const result = await commands.rowIds(client.databaseId, spec, offset, count);
        if (request !== selectionRequest.current) return;
        if (client.hasPending) {
          await client.whenSettled();
          const nextStart = firstRef.token && client.indexOfToken(firstRef.token);
          const nextEnd = lastRef.token && client.indexOfToken(lastRef.token);
          if (request === selectionRequest.current && nextStart !== undefined && nextEnd !== undefined) {
            selectRange(nextStart, nextEnd, all);
          }
          return;
        }
        if (
          revision !== client.revision || result.revision !== client.revision || result.revision !== client.rowVersion
        ) {
          client.refresh();
          reportError("The view changed. Select the rows again.");
          return;
        }
        replaceSelection(new Map(result.ids.map((id, index) => [id, offset + index])));
      } catch {
        reportError("Could not select the rows. Try again.");
      } finally {
        client.unwatchToken(firstRef);
        client.unwatchToken(lastRef);
      }
    })();
  };
  return {
    client,
    selected,
    savedView,
    viewId,
    setViewId,
    operators,
    search,
    setSearch,
    revealAll,
    setRevealAll,
    viewRef,
    selectionAnchor,
    selectionTokens,
    selectionRequest,
    view,
    total,
    commands,
    viewState,
    spec,
    specKey,
    collapsed,
    replaceSelection,
    selectRange,
    saveView,
    updateView,
  };
}
