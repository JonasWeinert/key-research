import type { IncomingMessage } from "node:http";
export class ApiHttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export const rejectRequest = (status: number, code: string, message: string): never => { throw new ApiHttpError(status, code, message); };
/** Check the actual socket and exact authority; never trust forwarded headers. */
export function checkRequest(request: IncomingMessage, port: number): URL {
  if (request.socket.remoteAddress !== "127.0.0.1") return rejectRequest(403, "forbidden", "Loopback clients only");
  for (const name of ["host", "authorization", "origin", "content-type", "content-length"]) {
    if (request.rawHeaders.filter((_, i) => i % 2 === 0 && request.rawHeaders[i].toLowerCase() === name).length > 1) return rejectRequest(400, "invalid_request", `Duplicate ${name} header`);
  }
  const authority = port === 80 ? "127.0.0.1" : `127.0.0.1:${port}`;
  if (request.headers.host !== authority && request.headers.host !== `127.0.0.1:${port}`) return rejectRequest(403, "forbidden", "Invalid local API Host");
  if (request.headers.origin !== undefined && request.headers.origin !== `http://${authority}` && request.headers.origin !== `http://127.0.0.1:${port}`) return rejectRequest(403, "forbidden", "Invalid local API Origin");
  if (!request.url?.startsWith("/") || request.url.startsWith("//") || request.url.includes("#")) return rejectRequest(400, "invalid_request", "Use a local request path");
  const url = new URL(request.url, `http://${authority}`);
  if (url.host !== authority) return rejectRequest(400, "invalid_request", "Use a local request path");
  return url;
}
export function bearer(request: IncomingMessage): string {
  const value = request.headers.authorization;
  if (typeof value !== "string" || !/^Bearer key_[A-Za-z0-9_-]{43}$/i.test(value)) return rejectRequest(401, "unauthorized", "A Key API bearer token is required");
  return value.slice(7);
}
export function readJson(request: IncomingMessage, limit = 1024 * 1024): Promise<unknown> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers["content-type"] ?? "")) return Promise.reject(new ApiHttpError(415, "unsupported_media_type", "Use application/json"));
  const length = request.headers["content-length"];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) return Promise.reject(new ApiHttpError(413, "body_too_large", "Request body is too large"));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let size = 0;
    const cleanup = () => { request.off("data", data); request.off("end", end); request.off("error", error); request.off("aborted", aborted); };
    const error = (cause: Error) => { cleanup(); reject(cause); };
    const aborted = () => error(new ApiHttpError(400, "invalid_request", "Request aborted"));
    const data = (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length;
      if (size > limit) { error(new ApiHttpError(413, "body_too_large", "Request body is too large")); request.resume(); }
      else chunks.push(bytes);
    };
    const end = () => {
      cleanup();
      try {
        // Fatal UTF-8 decoding prevents byte corruption becoming a different action input.
        resolve(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
      } catch { reject(new ApiHttpError(400, "invalid_json", "Request body must be valid UTF-8 JSON")); }
    };
    request.on("data", data); request.once("end", end); request.once("error", error); request.once("aborted", aborted);
  });
}
