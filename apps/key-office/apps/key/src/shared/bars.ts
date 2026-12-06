// S12: what the sidebar and the bottom bar show, in what order, and what is pinned there. The
// kernel keeps the choice with the layout (`themes.choose` › `layout.sidebar` / `bottomBar`,
// app-wide, and per workspace under `workspaces`); both bars and the Customise sheet arrange
// their entries with `arrangeBar`. An entry is a contribution (`<pluginId>/<id>`) or a pin
// (`pin:<target>`, the target a quick action `<pluginId>/<id>` or a palette command
// `command:<id>`). The default (no choice) is the bars as plugins contribute them.

export interface BarChoice { order?: string[]; hidden?: string[]; pins?: string[] }
export type BarName = "sidebar" | "bottomBar";
export interface WorkspaceBars { sidebar?: BarChoice; bottomBar?: BarChoice }

export const BAR_NAMES: readonly BarName[] = ["sidebar", "bottomBar"];
export const BAR_TITLE: Record<BarName, string> = { sidebar: "Sidebar", bottomBar: "Bottom Bar" };
export const MAX_BAR_ENTRIES = 128;
export const MAX_PINS = 32;

const CONTRIBUTED = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+\/[a-z0-9-]{1,32}$/;
const COMMAND = /^command:[A-Za-z0-9.\-_:/]{1,96}$/;

/** A pin's target: a quick action (`<pluginId>/<id>`) or a command (`command:<id>`). */
export const isPinTarget = (t: unknown): t is string => typeof t === "string" && (CONTRIBUTED.test(t) || COMMAND.test(t));
/** An entry of a bar: a contribution or a pin. */
export const isBarEntry = (id: unknown): id is string => typeof id === "string" && (id.startsWith("pin:") ? isPinTarget(id.slice(4)) : CONTRIBUTED.test(id));
export const pinEntry = (target: string) => `pin:${target}`;
export const commandPin = (command: string) => `command:${command}`;

/** A bar choice from untrusted input, or the reason it is not one (the kernel checks again). */
export function checkBarChoice(input: unknown): BarChoice {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("A bar is an order, hidden entries and pins");
  const value = input as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!["order", "hidden", "pins"].includes(key)) throw Error(`${key} is not part of a bar`);
  const list = (v: unknown, max: number, ok: (x: unknown) => boolean, what: string) => {
    if (!Array.isArray(v) || v.length > max || !v.every(ok)) throw Error(what);
    return [...new Set(v as string[])];
  };
  const out: BarChoice = {};
  if (value.order !== undefined) out.order = list(value.order, MAX_BAR_ENTRIES, isBarEntry, "A bar's entries are <pluginId>/<id> or pin:<target>");
  if (value.hidden !== undefined) out.hidden = list(value.hidden, MAX_BAR_ENTRIES, isBarEntry, "A bar's entries are <pluginId>/<id> or pin:<target>");
  if (value.pins !== undefined) out.pins = list(value.pins, MAX_PINS, isPinTarget, `A bar keeps at most ${MAX_PINS} pins, each a quick action or a command`);
  return out;
}

/** The bars a window in `workspaceId` draws: the workspace's own, else the app-wide ones. */
export function barsFor(layout: { sidebar?: BarChoice; bottomBar?: BarChoice; workspaces?: Record<string, WorkspaceBars> }, workspaceId?: string): Record<BarName, BarChoice> {
  const own = workspaceId ? layout.workspaces?.[workspaceId] : undefined;
  return { sidebar: own?.sidebar ?? layout.sidebar ?? {}, bottomBar: own?.bottomBar ?? layout.bottomBar ?? {} };
}
/** Whether `workspaceId` has bars of its own. */
export const hasOwnBars = (layout: { workspaces?: Record<string, WorkspaceBars> }, workspaceId?: string) => !!workspaceId && !!layout.workspaces?.[workspaceId];

export type Arranged<T> = { id: string; hidden: boolean } & ({ kind: "entry"; value: T } | { kind: "pin"; target: string });

/** The bar's entries and pins in the person's order: listed ones by their place, the rest where
 *  plugins put them (entries) or after them (pins, in the order they were pinned). An entry whose
 *  plugin is off is simply absent, and comes back at its place. */
export function arrangeBar<T>(entries: readonly { id: string; value: T }[], choice: BarChoice = {}): Arranged<T>[] {
  const order = choice.order ?? [];
  const hidden = new Set(choice.hidden ?? []);
  const all: { item: Arranged<T>; natural: number }[] = [
    ...entries.map((e, i) => ({ item: { kind: "entry" as const, id: e.id, value: e.value, hidden: hidden.has(e.id) }, natural: i })),
    ...(choice.pins ?? []).map((target, i) => ({ item: { kind: "pin" as const, id: pinEntry(target), target, hidden: hidden.has(pinEntry(target)) }, natural: entries.length + i })),
  ];
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  // Unlisted entries keep their place after the listed entry before them; unlisted pins go last.
  const placed = all.map((a, i) => {
    let r = rank(a.item.id);
    if (r === Number.POSITIVE_INFINITY && a.item.kind === "entry") {
      let before = -1;
      for (let j = i - 1; j >= 0; j--) if (rank(all[j]!.item.id) !== Number.POSITIVE_INFINITY) { before = rank(all[j]!.item.id); break; }
      r = before + 0.5;
    }
    return { ...a, r };
  });
  return placed.sort((a, b) => (a.r === b.r ? 0 : a.r - b.r) || a.natural - b.natural).map((p) => p.item);
}

/** `ids` with `id` moved by `step` places: the new full order. */
export function moveInBar(ids: readonly string[], id: string, step: number): string[] {
  const out = [...ids];
  const at = out.indexOf(id);
  const to = at + step;
  if (at < 0 || to < 0 || to >= out.length) return out;
  out.splice(at, 1);
  out.splice(to, 0, id);
  return out;
}
/** `ids` with `id` put before `before` (a drop), or at the end. */
export function dropInBar(ids: readonly string[], id: string, before?: string): string[] {
  const out = ids.filter((x) => x !== id);
  const at = before ? out.indexOf(before) : -1;
  out.splice(at < 0 ? out.length : at, 0, id);
  return out;
}

/** The choice with `target` pinned (at the end), or unpinned (its place and hidden mark gone). */
export function withPin(choice: BarChoice, target: string, pinned: boolean): BarChoice {
  const pins = choice.pins ?? [];
  if (pinned) {
    if (pins.includes(target)) return choice;
    if (pins.length >= MAX_PINS) throw Error(`A bar keeps at most ${MAX_PINS} pins`);
    return { ...choice, pins: [...pins, target] };
  }
  const id = pinEntry(target);
  return { ...choice, pins: pins.filter((p) => p !== target), order: (choice.order ?? []).filter((x) => x !== id), hidden: (choice.hidden ?? []).filter((x) => x !== id) };
}

/** A new order of the entries present now, with the ids of entries that are absent (their plugin
 *  is off) kept where they were: each after the id that came before it in `previous`. */
export function keepAbsent(present: readonly string[], previous: readonly string[] = []): string[] {
  const out = [...present];
  const here = new Set(present);
  previous.forEach((id, i) => {
    if (here.has(id) || out.includes(id)) return;
    const before = previous.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id);
  });
  return out;
}
