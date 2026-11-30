import { commandRegistry, type CommandRegistry, type CommandSpec } from "./registry";

export type SurfaceCommand = Omit<CommandSpec, "when" | "enabled" | "run"> & {
  enabled?: () => boolean;
  run: () => unknown;
};
interface Adapter { root: HTMLElement; surface: string; commands: Map<string, SurfaceCommand> }
interface State { adapters: Set<Adapter>; target?: Node; entries: Map<string, { count: number; off(): void }> }
const states = new WeakMap<CommandRegistry, State>();
function stateFor(registry: CommandRegistry): State {
  let state = states.get(registry);
  if (!state) { state = { adapters: new Set(), entries: new Map() }; states.set(registry, state); }
  return state;
}
const visible = (adapter: Adapter) => adapter.root.isConnected && !adapter.root.closest("[hidden], [inert], [aria-hidden='true']");
function focused(state: State, id?: string) {
  return [...state.adapters].filter(adapter => visible(adapter) && !!state.target && adapter.root.contains(state.target) && (!id || adapter.commands.has(id)))
    .sort((a, b) => a.root.contains(b.root) ? 1 : b.root.contains(a.root) ? -1 : 0)[0];
}
export const activeSurface = (registry: CommandRegistry = commandRegistry) => focused(stateFor(registry))?.surface;

/** One catalogue entry per id, with callbacks resolved against the owning focused tab.
 * Nested surfaces inherit parent actions; opening the palette retains the last target. */
export function registerSurfaceCommands(surface: string, root: HTMLElement, specs: readonly SurfaceCommand[], registry: CommandRegistry = commandRegistry) {
  const state = stateFor(registry), adapter: Adapter = { surface, root, commands: new Map(specs.map(spec => [spec.id, spec])) };
  state.adapters.add(adapter);
  const focus = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if ([...state.adapters].some(a => visible(a) && a.root.contains(target))) state.target = target;
    else if (!target.closest(".key-global-drawer, [aria-modal='true'], .kx-palette, .ne-popover")) state.target = undefined;
  };
  root.ownerDocument.addEventListener("focusin", focus, true);
  root.ownerDocument.addEventListener("pointerdown", focus, true);
  if (root.contains(root.ownerDocument.activeElement)) state.target = root.ownerDocument.activeElement!;
  const ids: string[] = [];
  for (const spec of specs) {
    const prior = state.entries.get(spec.id);
    if (prior) { prior.count++; ids.push(spec.id); continue; }
    const resolve = () => focused(state, spec.id)?.commands.get(spec.id);
    const off = registry.register({ ...spec, when: { surface }, ownsDefaultKeys: true,
      enabled: () => !!resolve() && (resolve()?.enabled?.() ?? true),
      run: async () => { await resolve()?.run(); },
    });
    state.entries.set(spec.id, { count: 1, off }); ids.push(spec.id);
  }
  let disposed = false;
  return () => {
    if (disposed) return; disposed = true;
    root.ownerDocument.removeEventListener("focusin", focus, true);
    root.ownerDocument.removeEventListener("pointerdown", focus, true);
    state.adapters.delete(adapter);
    for (const id of ids) {
      const entry = state.entries.get(id);
      if (entry && --entry.count === 0) { entry.off(); state.entries.delete(id); }
    }
  };
}
