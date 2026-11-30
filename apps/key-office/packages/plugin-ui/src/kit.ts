// The component kit (crates/key-plugin-api `ui.rs`, exported to schema/key-kit.json): the only
// components, props and slots a plugin's tree may use. Shared by the reconciler (which refuses
// anything else at once, so the plugin author sees the mistake) and the shell's validator.
import kitJson from "../../../../../docs/architecture/plugin-interfaces/schema/key-kit.json";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Handler { $handler: string }
/** A kit tree (key-plugin-api `Node`). */
export interface Node {
  component: string;
  key?: string | null;
  props?: Record<string, Json>;
  children?: Node[];
  slots?: Record<string, Node[]>;
}

export type PropType =
  | { type: "string" | "number" | "bool" | "handler" | "action" | "options" | "selection" }
  | { type: "enum"; values: string[] };
export interface ComponentSpec { props: Record<string, PropType>; slots: string[]; container: boolean }
export interface Kit { version: string; components: Record<string, ComponentSpec> }

export const KIT: Kit = kitJson as Kit;
export const KIT_VERSION = KIT.version;
export const isKitComponent = (name: string) => Object.hasOwn(KIT.components, name);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whether a prop value fits its kit type (the Rust `PropType::accepts`, mirrored). */
export function acceptsValue(spec: PropType, value: unknown): boolean {
  switch (spec.type) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "bool": return typeof value === "boolean";
    case "enum": return typeof value === "string" && spec.values.includes(value);
    case "handler": return isObject(value) && Object.keys(value).length === 1 && typeof value.$handler === "string";
    case "action":
      if (typeof value === "string") return value.length > 0;
      return isObject(value) && typeof value.name === "string" && value.name.length > 0 && (value.params === undefined || isObject(value.params)) && Object.keys(value).every((k) => k === "name" || k === "params");
    case "options":
      return Array.isArray(value) && value.every((o) => isObject(o) && typeof o.value === "string" && typeof o.label === "string" && Object.keys(o).every((k) => k === "value" || k === "label"));
    case "selection": return value === null || typeof value === "string" || (Array.isArray(value) && value.every((v) => typeof v === "string"));
  }
}
