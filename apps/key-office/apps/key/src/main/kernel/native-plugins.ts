// Compiled-in plugin packages (key-plugin, docs/architecture/plugin-packages.md) run inside each
// workspace's desktop host. The kernel decides which are on; this tells every host: a starting
// host hears which are off ahead of any other request (its prelude), the running ones when the
// kernel turns a plugin on or off (`plugins_state`). A host stops a turned-off package's
// instance and refuses its commands and actions; its data stays where it is.
import type { HostRequest } from "../rust-bridge";
import type { KernelClient } from "./client";

export class NativePluginStates {
  private disabled = new Set<string>();
  constructor(private readonly kernel: () => KernelClient, private readonly broadcast: (command: string, args: Record<string, unknown>) => Promise<unknown>) {}

  /** Reads which plugins are off from the kernel again. */
  async refresh(): Promise<void> {
    this.disabled = new Set((await this.kernel().plugins()).plugins.filter((p) => p.state === "disabled").map((p) => p.id));
  }

  /** Whether the kernel has the plugin on (as last heard). */
  isOn(id: string): boolean {
    return !this.disabled.has(id);
  }

  request(): HostRequest {
    return { command: "plugins_state", args: { disabled: [...this.disabled].sort() } };
  }

  /** The kernel's `plugin.stateChanged`: every running host hears the new set. */
  async stateChanged(event: { id: string; state: string }): Promise<void> {
    if (event.state === "disabled") this.disabled.add(event.id);
    else if (event.state === "enabled") this.disabled.delete(event.id);
    else return;
    const { command, args } = this.request();
    await this.broadcast(command, args).catch(() => undefined);
  }
}
