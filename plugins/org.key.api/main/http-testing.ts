import { Writable, Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
export function request(body: string | Buffer = "", headers: Record<string, string> = {}, url = "/v1/actions", method = "GET"): IncomingMessage {
  const stream = Readable.from([body]);
  return Object.assign(stream, { headers: { host: "127.0.0.1:47616", ...headers }, rawHeaders: Object.entries(headers).flat(), url, method, socket: { remoteAddress: "127.0.0.1" } }) as unknown as IncomingMessage;
}
export class MemoryResponse extends Writable {
  statusCode = 200;
  headers: Record<string, string> = {};
  headersSent = false;
  chunks: string[] = [];
  blocked = false;
  setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; }
  writeHead(status: number, headers: Record<string, string>) { this.statusCode = status; Object.entries(headers).forEach(([name, value]) => this.setHeader(name, value)); this.headersSent = true; return this; }
  _write(chunk: Buffer, _encoding: string, callback: (error?: Error) => void) { this.chunks.push(chunk.toString()); callback(); }
  override write(chunk: string | Buffer): boolean { super.write(chunk); return !this.blocked; }
  get text() { return this.chunks.join(""); }
  get body(): unknown { return JSON.parse(this.text); }
  get response() { return this as unknown as ServerResponse; }
}
