// Transport over key-office-host's dev WebSocket (`--dev-ws <port>`): one binary WebSocket message
// per frame, byte-identical to the stdio framing (docs/office/host-protocol.md): a u32 little-endian
// length of a JSON header, the header, then `binaryLength` bytes. Events arrive with `id: 0`.
import type { Transport } from "./client";
import type { HostEvent } from "./protocol";

interface ResponseHeader {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
  event?: string;
  binaryLength?: number;
  /** The JSON result travels as the binary body (results over 1 MiB). */
  json?: boolean;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Builds one request frame. */
export function encodeFrame(header: Record<string, unknown>, binary?: Uint8Array): Uint8Array {
  const head = encoder.encode(JSON.stringify({ ...header, binaryLength: binary?.byteLength ?? 0 }));
  const frame = new Uint8Array(4 + head.byteLength + (binary?.byteLength ?? 0));
  new DataView(frame.buffer).setUint32(0, head.byteLength, true);
  frame.set(head, 4);
  if (binary) frame.set(binary, 4 + head.byteLength);
  return frame;
}

/** Splits one frame into its header and binary body (a view into `data`, no copy). */
export function decodeFrame(data: ArrayBuffer | Uint8Array): { header: ResponseHeader; binary?: Uint8Array } {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < 4) throw new Error("short frame");
  const headLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  if (4 + headLen > bytes.byteLength) throw new Error("truncated frame header");
  const header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + headLen))) as ResponseHeader;
  const bodyLen = header.binaryLength ?? bytes.byteLength - 4 - headLen;
  const binary = bodyLen > 0 ? bytes.subarray(4 + headLen, 4 + headLen + bodyLen) : undefined;
  if (header.json && binary) {
    header.result = JSON.parse(decoder.decode(binary));
    return { header };
  }
  return { header, binary };
}

export class HostError extends Error {
  constructor(
    readonly command: string,
    message: string,
  ) {
    super(message);
    this.name = "HostError";
  }
}

interface Pending {
  command: string;
  resolve: (reply: { result: unknown; binary?: Uint8Array }) => void;
  reject: (error: Error) => void;
}

export class WebSocketTransport implements Transport {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(event: HostEvent) => void>();
  private closeListeners = new Set<(reason: string) => void>();
  /** Frames sent and answered (dev harness statistics). */
  stats = { sent: 0, received: 0, bytesIn: 0 };

  private constructor(private readonly socket: WebSocket) {
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", (e) => this.receive(e.data));
    socket.addEventListener("close", (e) => this.fail(`host connection closed${e.reason ? `: ${e.reason}` : ""}`));
    socket.addEventListener("error", () => this.fail("host connection failed"));
  }

  /** Connects to `ws://127.0.0.1:<port>` (or any URL); resolves once open. */
  static connect(url: string, timeoutMs = 5000): Promise<WebSocketTransport> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error(`no host at ${url}`));
      }, timeoutMs);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new WebSocketTransport(socket));
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`no host at ${url}`));
      });
    });
  }

  get open(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  invoke(command: string, args: unknown, binary?: Uint8Array): Promise<{ result: unknown; binary?: Uint8Array }> {
    if (!this.open) return Promise.reject(new HostError(command, "host not connected"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { command, resolve, reject });
      this.socket.send(encodeFrame({ id, command, args: args ?? {} }, binary));
      this.stats.sent++;
    });
  }

  onEvent(listener: (event: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onClose(listener: (reason: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(): void {
    this.socket.close();
  }

  private receive(data: unknown): void {
    if (!(data instanceof ArrayBuffer)) return;
    this.stats.received++;
    this.stats.bytesIn += data.byteLength;
    let frame: ReturnType<typeof decodeFrame>;
    try {
      frame = decodeFrame(data);
    } catch (e) {
      console.error("[key-docx] bad frame", e);
      return;
    }
    const { header, binary } = frame;
    if (header.id === 0) {
      const event = (header.result ?? header) as HostEvent;
      for (const l of this.listeners) l(event);
      return;
    }
    const p = this.pending.get(header.id);
    if (!p) return;
    this.pending.delete(header.id);
    if (header.ok) p.resolve({ result: header.result, binary });
    else p.reject(new HostError(p.command, header.error ?? "host error"));
  }

  private fail(reason: string): void {
    for (const p of this.pending.values()) p.reject(new HostError(p.command, reason));
    this.pending.clear();
    for (const l of this.closeListeners) l(reason);
    this.closeListeners.clear();
  }
}
