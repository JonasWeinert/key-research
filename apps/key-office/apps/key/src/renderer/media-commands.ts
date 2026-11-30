// D2 shim: A5 replaces this module with its shared registerCommand implementation.
export interface CommandSpec {
    id: string;
    title: string;
    category: string;
    keys: {
        mac: string[];
        other: string[];
    };
    when: string;
    enabled: () => boolean;
    run: () => unknown;
}
const commands = new Set<CommandSpec>();
export function registerCommand(spec: CommandSpec) { commands.add(spec); return () => { commands.delete(spec); }; }
export function runMediaCommand(id: string) { const spec = [...commands].reverse().find(c => c.id === id && c.enabled()); if (!spec)
    return false; void spec.run(); return true; }
export function mediaCommandSpecs() { return [...commands]; }
