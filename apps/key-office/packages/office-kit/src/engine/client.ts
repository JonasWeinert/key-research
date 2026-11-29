// How @key/docx-ui reaches key-office-host. The host app supplies a Transport: Key wires it to its
// Electron main process (which runs the host over stdio); the dev harness uses a WebSocket to
// `dev/server.mjs`, which runs the same binary.
import type { Args, CommandName, HostEvent, Result } from "./protocol";

export interface Reply<T> {
  result: T;
  /** Binary payload (tiles, exported files). */
  binary?: Uint8Array;
}

export interface CallOptions {
  /** Aborting drops the request if the transport still holds it (it then rejects); one already
   *  with the host is answered as usual. */
  signal?: AbortSignal;
}

export interface Transport {
  invoke(command: string, args: unknown, binary?: Uint8Array, options?: CallOptions): Promise<{ result: unknown; binary?: Uint8Array }>;
  onEvent(listener: (event: HostEvent) => void): () => void;
}

export class EngineClient {
  constructor(private readonly transport: Transport) {}

  async call<C extends CommandName>(command: C, args: Args<C>, binary?: Uint8Array, options?: CallOptions): Promise<Reply<Result<C>>> {
    const reply = await this.transport.invoke(command, args, binary, options);
    return { result: reply.result as Result<C>, binary: reply.binary };
  }

  /** Result only, for calls without a binary answer. */
  async run<C extends CommandName>(command: C, args: Args<C>, binary?: Uint8Array): Promise<Result<C>> {
    return (await this.call(command, args, binary)).result;
  }

  onEvent(listener: (event: HostEvent) => void): () => void {
    return this.transport.onEvent(listener);
  }
}
