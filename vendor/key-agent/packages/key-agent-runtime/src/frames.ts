// Key's host framing: a four-byte little-endian length, then a JSON control frame.
// Requests are {id, command, args, binaryLength: 0}; replies {id, ok, result|error,
// binaryLength: 0}; events are id 0 with an `event` name. No binary payloads.
import type { Readable, Writable } from "node:stream";

export const MAX_FRAME = 1024 * 1024;

export interface HostRequest {
  readonly id: number;
  readonly command: string;
  readonly args: Record<string, unknown>;
}

export type RequestHandler = (command: string, args: Record<string, unknown>) => Promise<unknown>;

export function encodeFrame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value));
  if (body.length === 0 || body.length > MAX_FRAME) throw new Error("Control frame exceeds 1 MiB");
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(body.length);
  return Buffer.concat([prefix, body]);
}

/** Splits a byte stream into control frames. Throws on a malformed or oversized frame. */
export class FrameDecoder {
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const frames: unknown[] = [];
    while (this.buffer.length >= 4) {
      const size = this.buffer.readUInt32LE(0);
      if (size === 0 || size > MAX_FRAME) throw new Error("Invalid control frame length");
      if (this.buffer.length < 4 + size) break;
      frames.push(JSON.parse(this.buffer.subarray(4, 4 + size).toString("utf8")));
      this.buffer = this.buffer.subarray(4 + size);
    }
    return frames;
  }
}

function parseRequest(value: unknown): HostRequest {
  if (typeof value !== "object" || value === null) throw new Error("Request must be an object");
  const frame = value as Record<string, unknown>;
  for (const key of Object.keys(frame)) {
    if (!["id", "command", "args", "headers", "binaryLength"].includes(key)) {
      throw new Error(`Unknown request field: ${key}`);
    }
  }
  if (!Number.isSafeInteger(frame.id) || (frame.id as number) <= 0) throw new Error("Invalid request id");
  if (typeof frame.command !== "string" || !frame.command) throw new Error("Invalid command");
  if (frame.binaryLength !== undefined && frame.binaryLength !== 0) {
    throw new Error("Binary payloads are not supported");
  }
  const args = frame.args ?? {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error("Invalid args");
  return { id: frame.id as number, command: frame.command, args: args as Record<string, unknown> };
}

/** Serves framed requests on a pair of streams until input ends. */
export function serveFrames(input: Readable, output: Writable, handler: RequestHandler) {
  const decoder = new FrameDecoder();
  const write = (value: unknown) => {
    if (!output.writableEnded) output.write(encodeFrame(value));
  };
  const emit = (event: string, result: unknown) => write({ id: 0, event, result, binaryLength: 0 });
  let closed!: () => void;
  const done = new Promise<void>((resolve) => (closed = resolve));
  input.on("data", (chunk: Buffer) => {
    let frames: unknown[];
    try {
      frames = decoder.push(chunk);
    } catch (error) {
      process.stderr.write(`key-agent: ${(error as Error).message}\n`);
      input.destroy();
      closed();
      return;
    }
    for (const frame of frames) {
      let request: HostRequest;
      try {
        request = parseRequest(frame);
      } catch (error) {
        const id = (frame as { id?: unknown })?.id;
        if (Number.isSafeInteger(id) && (id as number) > 0) {
          write({ id, ok: false, error: (error as Error).message, binaryLength: 0 });
        }
        continue;
      }
      handler(request.command, request.args).then(
        (result) => write({ id: request.id, ok: true, result: result ?? null, binaryLength: 0 }),
        (error: unknown) =>
          write({
            id: request.id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            binaryLength: 0,
          }),
      );
    }
  });
  input.on("end", () => closed());
  input.on("close", () => closed());
  return { emit, done };
}
