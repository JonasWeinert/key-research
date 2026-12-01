import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { RustHost, type HostRequest } from "../../../apps/key-office/apps/key/src/main/rust-bridge";
import type { AgentArgs, AgentResults } from "./protocol";

/** Opt-in process plumbing. Registering a model UI waits for the provider runtime.
 * No process starts until invoke; Rust owns session persistence and tool decisions. */
export class AgentHost {
  private host?: RustHost;
  private ended = false;
  constructor(
    private readonly executable: string,
    private readonly dataDirectory: string,
    private readonly options: {
      /** A Node-based fork can supply its script path before the data-dir arguments. */
      argsPrefix?: string[];
      /** Trusted main-process setup (e.g. B2 discovery), sent again after a crash. */
      prelude?: () => HostRequest[];
      onEvent?: (name: string, result?: unknown) => void;
      onExit?: (error: Error) => void;
    } = {},
  ) {
    if (!isAbsolute(dataDirectory)) throw new Error("Agent data directory must be absolute");
  }
  available(): boolean { return existsSync(this.executable); }
  running(): boolean { return this.host?.isRunning() ?? false; }
  private process(): RustHost {
    if (this.host) return this.host;
    const host = new RustHost({
      executable: this.executable,
      args: [...(this.options.argsPrefix ?? []), "--data-dir", this.dataDirectory],
      label: "The agent host",
      prelude: this.options.prelude,
      onEvent: this.options.onEvent,
      onExit: (error) => {
        if (this.host !== host) return;
        this.host = undefined;
        this.options.onExit?.(error);
      },
    });
    this.host = host;
    return host;
  }
  invoke<K extends keyof AgentArgs>(command: K, args: AgentArgs[K]): Promise<AgentResults[K]> {
    if (this.ended) return Promise.reject(new Error("The agent host has stopped"));
    if (!this.available()) return Promise.reject(new Error("The agent host is not built"));
    return this.process().invoke(command, args) as Promise<AgentResults[K]>;
  }
  async shutdown(): Promise<boolean> {
    this.ended = true;
    const host = this.host;
    this.host = undefined;
    return host ? host.shutdown() : true;
  }
}
