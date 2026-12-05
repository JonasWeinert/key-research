import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** A plugin's queryable field, as the catalogue's `plugin.data.columns` lists it. */
export interface PluginField {
  /** `<plugin id>#<field>`: a `pluginField` column's config key. */
  key: string;
  plugin: string;
  field: string;
  label: string;
  type: string;
  options?: string[];
  searchable?: boolean;
}

const bridge = () => (window as unknown as { key?: Bridge }).key;

/** The installed plugins' queryable fields (one typed catalogue action). Empty when the
 *  bridge is absent (tests, specimens) or the call fails. */
export async function loadPluginFields(workspaceId: string): Promise<PluginField[]> {
  try {
    const fields = await bridge()?.action<PluginField[]>("plugin.data.columns", { workspaceId });
    return Array.isArray(fields) ? fields.filter(field => typeof field?.key === "string" && typeof field.label === "string") : [];
  } catch {
    return [];
  }
}

/** A column showing a plugin field of each row's subject. The store fills it; it is read-only. */
export function pluginFieldColumn(id: string, field: PluginField): DatabaseColumn {
  return { id, name: field.label, type: "pluginField", config: { key: field.key } };
}

/** The cell's text: lists joined, objects as compact JSON, booleans as Checked. */
export function pluginFieldText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "Checked" : "Unchecked";
  if (Array.isArray(value)) return value.map(item => typeof item === "string" ? item : JSON.stringify(item)).join(", ");
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);
}
