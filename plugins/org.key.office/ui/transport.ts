// @key/docx-ui's Transport in Key: a MessagePort of this page's own to the main process's DOCX
// host (main/office-host.ts), asked for once and shared by every document tab of the window.
// Requests are `{ id, command, args, binary? }`; answers come back by id (tiles out of order).
import type { HostEvent, Transport } from "@key/docx-ui";
import { isPluginEnabled, subscribePlugins } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";

/** Key's own events beside the host's: the engine process ended, with its documents. */
export type KeyDocxEvent = HostEvent | { event: "host.exited"; message: string };

type Answer = { id: number; ok: boolean; result?: unknown; error?: string; binary?: Uint8Array };
type Pending = { resolve: (value: { result: unknown; binary?: Uint8Array }) => void; reject: (error: Error) => void };

interface DocxBridge {
  connect(): void;
  available(): Promise<boolean>;
}
const docxBridge = () => (window as unknown as { key?: { docx?: DocxBridge } }).key?.docx;

let port: Promise<MessagePort> | undefined;
let cancelConnect: (() => void) | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();
const listeners = new Set<(event: KeyDocxEvent) => void>();

function connect(): Promise<MessagePort> {
  port ??= new Promise<MessagePort>((resolve, reject) => {
    const bridge = docxBridge();
    if (!bridge) return reject(new Error("The document editor runs in Key's app window only"));
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || (event.data as { type?: unknown })?.type !== "key:docx-port" || !event.ports[0]) return;
      window.removeEventListener("message", onMessage);
      cancelConnect = undefined;
      const channel = event.ports[0];
      channel.onmessage = (message) => receive(message.data, channel);
      channel.start();
      resolve(channel);
    };
    cancelConnect = () => {
      window.removeEventListener("message", onMessage);
      cancelConnect = undefined;
      reject(new Error("Office is turned off"));
    };
    window.addEventListener("message", onMessage);
    bridge.connect();
  });
  return port;
}

function receive(data: unknown, channel: MessagePort) {
  const message = data as Answer & { event?: KeyDocxEvent; barrier?: number };
  // The main process wants to know that everything sent before this has reached it (a save
  // before a tab or Key goes, main/office-host.ts `settle`): it comes back behind those.
  if (typeof message?.barrier === "number") return channel.postMessage({ barrier: message.barrier });
  if (message?.event) {
    // A crash answers nothing still waiting (the main process rejects those itself).
    for (const listener of listeners) listener(message.event);
    return;
  }
  const waiting = pending.get(message.id);
  if (!waiting) return;
  pending.delete(message.id);
  if (message.ok) waiting.resolve({ result: message.result, binary: message.binary });
  else waiting.reject(new Error(message.error ?? "The document engine failed"));
}

/** Office turned off: its main half ended the engine and this page's port, so the port is let go
 *  and whatever still waits is answered; turned on again, the next request asks for a new one. */
export function resetDocxTransport(): void {
  const was = port;
  port = undefined;
  cancelConnect?.();
  void was?.then((channel) => channel.close(), () => undefined);
  for (const [id, waiting] of pending) {
    pending.delete(id);
    waiting.reject(new Error("Office is turned off"));
  }
}
let officeOn = isPluginEnabled("org.key.office");
subscribePlugins(() => {
  const on = isPluginEnabled("org.key.office");
  if (officeOn && !on) resetDocxTransport();
  officeOn = on;
});

/** Whether this copy of Key has the engine (a development checkout may not have built it). */
export const docxAvailable = () => docxBridge()?.available().catch(() => false) ?? Promise.resolve(false);

/** Host events, Key's `host.exited` included (the editor's own transport filters it out). */
export function onDocxEvent(listener: (event: KeyDocxEvent) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const docxTransport: Transport = {
  async invoke(command, args, binary, options) {
    const signal = options?.signal;
    if (signal?.aborted) throw new Error("Cancelled");
    const channel = await connect();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      // Aborted (a tile scrolled away): the main process drops it if it still waits there; the
      // answer still comes (Cancelled, or the tile when the host had it already).
      const abort = () => channel.postMessage({ cancel: id });
      signal?.addEventListener("abort", abort, { once: true });
      const done = () => signal?.removeEventListener("abort", abort);
      pending.set(id, {
        resolve: (value) => {
          done();
          resolve(value);
        },
        reject: (error) => {
          done();
          reject(error);
        },
      });
      // The bytes are copied once into the main process; the page keeps its own.
      channel.postMessage({ id, command, args: args ?? {}, ...(binary ? { binary } : {}) });
    });
  },
  onEvent(listener) {
    return onDocxEvent((event) => {
      if (event.event !== "host.exited") listener(event);
    });
  },
};
