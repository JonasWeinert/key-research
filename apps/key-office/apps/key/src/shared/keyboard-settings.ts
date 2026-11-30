import { normalizeBinding } from "./command-keys";
export type Keymap = Readonly<Record<string, readonly string[]>>;
export interface KeyboardSettings { keymap: Keymap; vim: boolean }
export const DEFAULT_KEYBOARD: KeyboardSettings = { keymap: {}, vim: false };
export function validateKeymap(input: unknown): { keymap: Keymap; errors: string[] } {
  const errors: string[] = [], entries: [string, string[]][] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { keymap: {}, errors: ["Keymap must be a JSON object keyed by command id."] };
  if (Object.keys(input).length > 1000) errors.push("A keymap can contain at most 1000 commands.");
  for (const [id, bindings] of Object.entries(input).slice(0, 1000)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id)) { errors.push(`Invalid command id: ${id}`); continue; }
    if (!Array.isArray(bindings) || bindings.length > 8 || bindings.some(b => typeof b !== "string" || b.length > 100)) { errors.push(`${id}: use an array of up to eight key bindings.`); continue; }
    try { entries.push([id, [...new Set(bindings.map(normalizeBinding))]]); }
    catch (error) { errors.push(`${id}: ${(error as Error).message}`); }
  }
  return { keymap: Object.fromEntries(entries), errors };
}
export function parseKeymap(json: string) {
  try { return validateKeymap(JSON.parse(json)); }
  catch { return { keymap: {} as Keymap, errors: ["Keymap is not valid JSON."] }; }
}
export function sanitizeKeyboard(input: unknown): KeyboardSettings {
  const value = input && typeof input === "object" ? input as Partial<KeyboardSettings> : {};
  return { keymap: value.keymap ? validateKeymap(value.keymap).keymap : {}, vim: value.vim === true };
}
