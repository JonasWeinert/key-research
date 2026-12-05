// Plugins' queryable fields (a manifest's data.itemFields.queryable) in the library: table
// columns that read their values for the rows on screen only, sort keys, and an inspector
// section for the selected source. The store answers plugin.data.columns (which fields) and
// plugin.data.columnValues (values for explicit ids and keys); sorts name them plugin:<key>.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { FieldRow, Input, Select } from "@key/design-system";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { pluginManifests } from "../../../apps/key-office/apps/key/src/renderer/contributions/plugin-manifests";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import type { ColumnSetting } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** A plugin's queryable field (plugin.data.columns). `key` is `<plugin id>#<field>`. */
export interface PluginColumn {
  key: string;
  plugin: string;
  field: string;
  label: string;
  type: "text" | "number" | "date" | "checkbox" | "select" | "multiselect" | "url";
  options?: string[];
  /** The person may change it; otherwise only the plugin writes it. */
  editable?: boolean;
}

/** The column id and sort field of a plugin field: `plugin:<plugin id>#<field>`. */
export const pluginField = (column: Pick<PluginColumn, "key">) => `plugin:${column.key}`;
export const pluginName = (id: string) => pluginManifests.find((m) => m.id === id)?.name ?? id;

/** The workspace's plugin fields; read again when `refresh` changes. Empty while none. */
export function usePluginColumns(workspaceId: string, refresh?: unknown): PluginColumn[] {
  const [columns, setColumns] = useState<PluginColumn[]>([]);
  useEffect(() => {
    let current = true;
    void libraryAction("plugin.data.columns", { workspaceId })
      .then((found) => current && setColumns((previous) => (JSON.stringify(previous) === JSON.stringify(found) ? previous : found)))
      .catch(() => current && setColumns([]));
    return () => {
      current = false;
    };
  }, [workspaceId, refresh]);
  return columns;
}

/** Values read so far, per source id and key. A cell subscribes to its own value only, so a
 *  page arriving re-renders the cells it fills, not the table. */
export class PluginValues {
  private values = new Map<string, Record<string, unknown>>();
  private read = new Map<string, Set<string>>();
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get(id: string, key: string): unknown {
    return this.values.get(id)?.[key];
  }
  /** Ids not yet read for every key. */
  missing(ids: string[], keys: string[]): string[] {
    return ids.filter((id) => {
      const done = this.read.get(id);
      return !done || keys.some((k) => !done.has(k));
    });
  }
  put(ids: string[], keys: string[], found: Record<string, Record<string, unknown>>) {
    for (const id of ids) {
      const done = this.read.get(id) ?? new Set<string>();
      keys.forEach((k) => done.add(k));
      this.read.set(id, done);
      const values = { ...this.values.get(id) };
      for (const k of keys) {
        if (found[id] && k in found[id]) values[k] = found[id][k];
        else delete values[k];
      }
      this.values.set(id, values);
    }
    this.listeners.forEach((l) => l());
  }
  /** One value changed here (the inspector). */
  set(id: string, key: string, value: unknown) {
    const values = { ...this.values.get(id) };
    if (value === undefined || value === null) delete values[key];
    else values[key] = value;
    this.values.set(id, values);
    this.listeners.forEach((l) => l());
  }
  /** Forget everything (the library changed): cells keep their values until the next read. */
  invalidate() {
    this.read.clear();
  }
}

/** The plugin columns the view shows (they start hidden). */
export function shownPluginKeys(columns: PluginColumn[], settings: ColumnSetting[]): string[] {
  const shown = new Set(settings.filter((s) => s.hidden === false).map((s) => s.id));
  return columns.filter((c) => shown.has(pluginField(c))).map((c) => c.key);
}

const PAGE = 200;

/** Reads the shown plugin columns' values for the rows on screen, in pages, once each. A
 *  scroll waits until the rows settle (60 ms), so a fast fling reads only where it stops. */
export function usePluginValueLoader(store: PluginValues, workspaceId: string, ids: string[], keys: string[], refresh?: unknown) {
  const idList = ids.join("\n");
  const keyList = keys.join("\n");
  useEffect(() => {
    store.invalidate();
  }, [store, refresh, workspaceId]);
  useEffect(() => {
    if (!keyList || !idList) return;
    let current = true;
    const t = setTimeout(async () => {
      const wanted = keyList.split("\n");
      const missing = store.missing(idList.split("\n"), wanted);
      for (let at = 0; at < missing.length && current; at += PAGE) {
        const page = missing.slice(at, at + PAGE);
        try {
          const found = await libraryAction("plugin.data.columnValues", { workspaceId, ids: page, keys: wanted });
          if (current) store.put(page, wanted, found);
        } catch {
          return;
        }
      }
    }, 60);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [store, workspaceId, idList, keyList, refresh]);
}

/** A plugin value as text: lists joined, checkboxes as Yes, dates as dates. */
export function pluginValueText(type: PluginColumn["type"], value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return value.map((v) => pluginValueText("text", v)).join(", ");
  if (type === "checkbox") return value === true || value === "true" || value === 1 ? "Yes" : "No";
  if (type === "date" && (typeof value === "string" || typeof value === "number")) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function PluginCell({ store, id, column }: { store: PluginValues; id: string; column: PluginColumn }) {
  const value = useSyncExternalStore(store.subscribe, () => store.get(id, column.key));
  return <>{pluginValueText(column.type, value)}</>;
}

/** One table column per plugin field, hidden until shown in the Columns picker. */
export function usePluginTableColumns(columns: PluginColumn[], store: PluginValues): DatabaseColumn<Source>[] {
  return useMemo(
    () =>
      columns.map<DatabaseColumn<Source>>((c) => ({
        id: pluginField(c),
        label: c.label,
        icon: "puzzle",
        width: 130,
        hidden: true,
        numeric: c.type === "number",
        sortField: pluginField(c),
        render: (s) => <PluginCell store={store} id={s.id} column={c} />,
      })),
    [columns, store],
  );
}

/** Sort and group choices: `[plugin:<key>, label]`. Lists are not grouped. */
export const pluginSortFields = (columns: PluginColumn[]): [string, string][] => columns.map((c) => [pluginField(c), c.label]);
export const pluginGroupFields = (columns: PluginColumn[]): [string, string][] => columns.filter((c) => c.type !== "multiselect").map((c) => [pluginField(c), c.label]);

/** The inspector's section: each plugin's fields on the selected source, under the plugin's
 *  name. Read-only unless the plugin declares a field editable. */
export function PluginFieldsSection({ workspaceId, sourceId }: { workspaceId: string; sourceId: string }) {
  const columns = usePluginColumns(workspaceId);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [error, setError] = useState("");
  const keys = columns.map((c) => c.key).join("\n");
  useEffect(() => {
    let current = true;
    setError("");
    if (!keys) return setValues({});
    void libraryAction("plugin.data.columnValues", { workspaceId, ids: [sourceId], keys: keys.split("\n") })
      .then((found) => current && setValues(found[sourceId] ?? {}))
      .catch(() => current && setValues({}));
    return () => {
      current = false;
    };
  }, [workspaceId, sourceId, keys]);
  const byPlugin = useMemo(() => {
    const groups = new Map<string, PluginColumn[]>();
    for (const c of columns) groups.set(c.plugin, [...(groups.get(c.plugin) ?? []), c]);
    return [...groups.entries()];
  }, [columns]);
  if (!columns.length) return null;
  const commit = async (c: PluginColumn, next: unknown) => {
    const empty = next === undefined || next === null || next === "" || (Array.isArray(next) && !next.length);
    const before = values[c.key];
    setValues((v) => ({ ...v, [c.key]: empty ? undefined : next }));
    setError("");
    try {
      const item = { kind: "source" as const, id: sourceId };
      if (empty) await libraryAction("plugin.data.field.delete", { workspaceId, plugin: c.plugin, item, field: c.field, undoable: true });
      else await libraryAction("plugin.data.field.set", { workspaceId, plugin: c.plugin, item, field: c.field, data: next, undoable: true });
      window.dispatchEvent(new CustomEvent(PLUGIN_FIELD_CHANGED, { detail: { workspaceId, id: sourceId, key: c.key, value: empty ? undefined : next } }));
    } catch (e) {
      setValues((v) => ({ ...v, [c.key]: before }));
      setError(String(e).replace(/^Error: /, ""));
    }
  };
  return (
    <section className="kx-inspector-section kx-inspector-facts kx-plugin-fields">
      {byPlugin.map(([plugin, fields]) => (
        <div key={plugin} className="kx-plugin-fields-group">
          <h4>{pluginName(plugin)}</h4>
          {fields.map((c) => (
            <FieldRow key={c.key} label={<span title={c.label}>{c.label}</span>}>
              {c.editable ? (
                <PluginFieldControl column={c} value={values[c.key]} onCommit={(v) => void commit(c, v)} />
              ) : (
                <output title={`Set by ${pluginName(plugin)}`}>{pluginValueText(c.type, values[c.key]) || "—"}</output>
              )}
            </FieldRow>
          ))}
        </div>
      ))}
      {error && (
        <small className="kx-plugin-fields-error" role="alert">
          {error}
        </small>
      )}
    </section>
  );
}

/** Window event when the inspector changed a plugin field: the table's cells follow. */
export const PLUGIN_FIELD_CHANGED = "key:plugin-field-changed";

function PluginFieldControl({ column: c, value, onCommit }: { column: PluginColumn; value: unknown; onCommit: (v: unknown) => void }) {
  const text = pluginValueText(c.type === "date" || c.type === "checkbox" ? "text" : c.type, value);
  if (c.type === "checkbox") return <input type="checkbox" className="kx-switch" aria-label={c.label} checked={value === true} onChange={(e) => onCommit(e.target.checked)} />;
  if (c.type === "select")
    return (
      <Select aria-label={c.label} value={text} onChange={(e) => onCommit(e.target.value || null)}>
        <option value="">—</option>
        {[...new Set([...(c.options ?? []), ...(text ? [text] : [])])].map((o) => (
          <option key={o}>{o}</option>
        ))}
      </Select>
    );
  return (
    <Input
      key={`${c.key}:${text}`}
      aria-label={c.label}
      type={c.type === "date" ? "date" : "text"}
      inputMode={c.type === "number" ? "decimal" : undefined}
      defaultValue={c.type === "date" ? String(value ?? "").slice(0, 10) : text}
      placeholder="—"
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next === (c.type === "date" ? String(value ?? "").slice(0, 10) : text)) return;
        if (c.type === "number") {
          if (next && !Number.isFinite(Number(next))) return void (e.target.value = text);
          return onCommit(next ? Number(next) : null);
        }
        if (c.type === "multiselect")
          return onCommit(
            next
              ? next
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : null,
          );
        onCommit(next || null);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
