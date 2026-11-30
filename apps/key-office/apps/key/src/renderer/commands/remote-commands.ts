import { type CommandMetadata, type CommandRegistry } from "./registry";
/** Native-reader metadata becomes guarded shell proxies; no domain logic crosses this seam. */
export function registerRemoteCommands(registry: CommandRegistry, viewId: string, specs: CommandMetadata[], run: (viewId: string, id: string) => void | Promise<unknown>) {
  const disposers = specs.map(spec => registry.register({ ...spec, when: { ...spec.when, view: viewId }, run: () => run(viewId, spec.id) }));
  return () => disposers.forEach(dispose => dispose());
}
