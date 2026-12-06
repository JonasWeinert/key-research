/** Native menus project renderer metadata; execution returns to the owning renderer. */
import { electronAccelerator, resolvedBinding, type KeyPlatform } from "../shared/command-keys";
import { validateKeymap, type Keymap } from "../shared/keyboard-settings";
export interface MenuCommand { id: string; title: string; category?: string; keys?: Partial<Record<KeyPlatform, readonly string[]>>; when?: Record<string, string | boolean> }
export function menuCommands(input: unknown): MenuCommand[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 1000).flatMap(raw => {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(raw.id) || typeof raw.title !== "string" || raw.title.length > 200) return [];
    const keys: MenuCommand["keys"] = {};
    for (const platform of ["mac", "windows", "linux"] as const) {
      const validated = validateKeymap({ binding: raw.keys?.[platform] ?? [] });
      keys[platform] = validated.keymap.binding ?? [];
    }
    const when = raw.when && typeof raw.when === "object" ? Object.fromEntries(Object.entries(raw.when).filter(([k, v]) => k.length < 80 && (typeof v === "string" || typeof v === "boolean"))) as MenuCommand["when"] : undefined;
    return [{ id: raw.id, title: raw.title, category: typeof raw.category === "string" ? raw.category.slice(0, 200) : "Reader", keys, when }];
  });
}
interface MenuEntry { id?: string; label?: string; accelerator?: string; click?: (...args: any[]) => void; submenu?: any; registerAccelerator?: boolean }
/** `titled`: entries that keep their own label (the menu bar's contributed entries, titled by
 *  their manifest), where others take the command's title. */
export function projectCommandMenus<T extends MenuEntry>(template: T[], commands: readonly MenuCommand[], keymap: Keymap, platform: KeyPlatform, run: (id: string) => void, titled?: WeakSet<object>): T[] {
  const specs = new Map(commands.map(spec => [spec.id, spec]));
  const keysFor = (spec: MenuCommand) => Object.hasOwn(keymap, spec.id) ? keymap[spec.id] : spec.keys?.[platform] ?? [];
  const ambiguous = (keys: string, command: MenuCommand) => commands.some(other => other.id !== command.id &&
    Object.entries(command.when ?? {}).every(([k, v]) => !(k in (other.when ?? {})) || other.when![k] === v) && keysFor(other).some(k => resolvedBinding(k, platform) === resolvedBinding(keys, platform)));
  return template.map(entry => {
    const copy = { ...entry };
    if (Array.isArray(entry.submenu)) copy.submenu = projectCommandMenus(entry.submenu, commands, keymap, platform, run, titled);
    const id = entry.id?.startsWith("command:") ? entry.id.slice(8) : undefined;
    const spec = id && specs.get(id);
    if (!spec) return copy;
    const binding = keysFor(spec)[0];
    // A help topic's palette row reads "Help: …"; in the Help menu the menu says so.
    if (!titled?.has(entry)) copy.label = spec.category === "Help" ? spec.title.replace(/^Help: /, "") : spec.title;
    copy.accelerator = binding && !ambiguous(binding, spec) ? electronAccelerator(binding, platform) : undefined;
    // Context and enabled checks happen at execution time, in the source registry.
    copy.click = () => run(spec.id);
    return copy;
  });
}

/** The Help menu: the help topics plugins contribute to the focused window (the renderer's
 *  commands in the Help category, contributions/help.tsx), in its order. None: no Help menu. */
export function helpMenu<T extends MenuEntry & { role?: string; type?: string }>(commands: readonly MenuCommand[]): T[] {
  const topics = commands.filter(c => c.category === "Help");
  if (!topics.length) return [];
  return [{ role: "help", submenu: topics.map(c => ({ id: `command:${c.id}`, label: c.title.replace(/^Help: /, "") })) } as T];
}
