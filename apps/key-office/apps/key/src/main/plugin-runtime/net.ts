// The kernel's `net` service for sandboxed plugins (plugins.md §2.7, §3.3 "Network"): a WASM
// plugin's `net.fetch` import and a JS worker's `key.net.fetch` both come here as
// `plugin:<id>`. Every hop, redirects included, is decided by the kernel (`net.decide`: HTTPS
// to a host the manifest's `network` permission lists, audited), then fetched one hop at a time
// by the plugin host's safe HTTP (crates/key-plugin-host net.rs on crates/key-safe-http): exact
// host, public addresses only, no cookies or credentials of the person's, bounded in size, time
// and rate per plugin. Main never fetches for a plugin itself.
import type { Verdict } from "../../shared/kernel";
import type { SecretPlacement, SecretPlaced } from "../kernel/client";

export interface NetRequest {
  method: string;
  url: string;
  headers: { name: string; value: string }[];
  /** Base64. */
  body?: string | null;
  /** One of the plugin's own secrets the kernel places into the first hop: `{name, query}` or
   *  `{name, header}`. The plugin never sees the value. */
  secret?: unknown;
  /** Set here only, after the kernel allowed the hop: the loopback port of a `localService`
   *  grant (M2), which key-plugin-host then opens for this one hop. */
  localPort?: number;
}
export interface NetResponse { status: number; headers: { name: string; value: string }[]; body: string }
export type NetReply = { ok: true; result: NetResponse } | { ok: false; code: string; message: string };

export interface NetDeps {
  /** The kernel's decision for one hop. */
  decide(pluginId: string, url: string): Promise<Verdict>;
  /** One hop through the plugin host's safe HTTP; a 3xx answers with its `location`. Undefined
   *  while the plugin host is not running. */
  hop?(pluginId: string, request: NetRequest): Promise<{ ok: true; result: NetResponse & { location?: string } } | { ok: false; code: string; message: string }>;
  /** Books a hop's bytes (sent and received) to the plugin on the kernel's ledger. */
  book?(pluginId: string, bytes: number): void;
  /** kernel.secrets per plugin: where the kernel puts a secret the request names (refused
   *  without the `secrets` grant, for an unset secret or a host outside the network grant). */
  place?(pluginId: string, url: string, secret: SecretPlacement): Promise<SecretPlaced>;
}

/** About how many bytes a hop moved: request line, headers and body out; headers and body in. */
export function hopBytes(request: NetRequest, response?: NetResponse): number {
  const headers = (list: { name: string; value: string }[]) => list.reduce((n, h) => n + h.name.length + h.value.length + 4, 0);
  const base64 = (text?: string | null) => (text ? Math.floor((text.length * 3) / 4) : 0);
  const sent = request.method.length + request.url.length + 12 + headers(request.headers) + base64(request.body);
  return sent + (response ? 16 + headers(response.headers) + base64(response.body) : 0);
}

/** The plugin's placement, checked for shape. */
function placement(raw: unknown): SecretPlacement | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string") return undefined;
  return { name: r.name, ...(typeof r.query === "string" ? { query: r.query } : {}), ...(typeof r.header === "string" ? { header: r.header } : {}) };
}

/** The port of a URL naming this computer's loopback (127.0.0.1, localhost, [::1]) with an
 *  explicit port, as the kernel's `net.decide` reads it; undefined for any other URL. */
export function loopbackPort(url: string): number | undefined {
  try {
    const u = new URL(url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || !u.port) return undefined;
    const host = u.hostname.replace(/\.$/, "").toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]" ? Number(u.port) : undefined;
  } catch {
    return undefined;
  }
}

export const MAX_REDIRECTS = 5;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const MAX_HEADERS = 64;

/** A plugin's request as it came over its port or the WASM host, checked for shape. */
export function netRequest(raw: unknown): NetRequest | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "net.fetch takes {url, method?, headers?, body?}";
  const r = raw as Record<string, unknown>;
  if (typeof r.url !== "string" || !r.url || r.url.length > 8192) return "net.fetch needs a url";
  const method = typeof r.method === "string" ? r.method.toUpperCase() : "GET";
  if (!METHODS.has(method)) return `net.fetch does not send ${String(r.method)}`;
  const list = Array.isArray(r.headers) ? r.headers : r.headers && typeof r.headers === "object" ? Object.entries(r.headers as Record<string, unknown>).map(([name, value]) => ({ name, value })) : [];
  if (list.length > MAX_HEADERS) return `net.fetch sends at most ${MAX_HEADERS} headers`;
  const headers: { name: string; value: string }[] = [];
  for (const h of list) {
    const { name, value } = (h ?? {}) as { name?: unknown; value?: unknown };
    if (typeof name !== "string" || typeof value !== "string") return "Each header is {name, value} text";
    headers.push({ name, value });
  }
  if (r.body !== undefined && r.body !== null && typeof r.body !== "string") return "net.fetch's body is base64 text";
  return { method, url: r.url, headers, ...(typeof r.body === "string" ? { body: r.body } : {}), ...(r.secret ? { secret: r.secret } : {}) };
}

export class PluginNet {
  constructor(private readonly deps: NetDeps) {}

  async fetch(pluginId: string, request: NetRequest): Promise<NetReply> {
    const hop = this.deps.hop;
    if (!hop) return { ok: false, code: "target_unavailable", message: "Key's network service for plugins is not running" };
    let current: NetRequest = { ...request };
    delete current.secret;
    // Only this service marks a hop as a local service's, after the kernel's word.
    delete current.localPort;
    if (request.secret) {
      // The kernel places the secret into the first hop only; a redirect is a new request
      // and never carries it (the plugin can ask again for the new URL).
      const wanted = placement(request.secret);
      if (!wanted) return { ok: false, code: "invalid_params", message: "A secret is named as {name, query} or {name, header}" };
      if (!this.deps.place) return { ok: false, code: "unauthorized", message: "Plugin secrets are not available here" };
      const placed = await this.deps.place(pluginId, request.url, wanted).catch((error: unknown): SecretPlaced => ({ verdict: "refuse", status: 503, code: "kernel_unavailable", message: error instanceof Error ? error.message : String(error) }));
      if (placed.verdict !== "allow") return { ok: false, code: placed.code, message: placed.message };
      if (placed.insert.header) current.headers = [...current.headers.filter((h) => h.name.toLowerCase() !== placed.insert.header![0].toLowerCase()), { name: placed.insert.header[0], value: placed.insert.header[1] }];
      if (placed.insert.query) { const url = new URL(current.url); url.searchParams.set(placed.insert.query[0], placed.insert.query[1]); current.url = url.toString(); }
    }
    const secretHeader = request.secret ? placement(request.secret)?.header?.toLowerCase() : undefined;
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      // A kernel that cannot decide refuses (fail closed).
      const verdict = await this.deps.decide(pluginId, current.url).catch((error: unknown): Verdict => ({ verdict: "refuse", status: 503, code: "kernel_unavailable", message: error instanceof Error ? error.message : String(error) }));
      if (verdict.verdict !== "allow") {
        return { ok: false, code: verdict.verdict === "refuse" ? verdict.code : "scope_denied", message: verdict.verdict === "refuse" ? verdict.message : `${current.url} is outside the plugin's network grant` };
      }
      const port = loopbackPort(current.url);
      const reply = await hop(pluginId, port === undefined ? current : { ...current, localPort: port }).catch((error: unknown) => ({ ok: false as const, code: "target_unavailable", message: error instanceof Error ? error.message : String(error) }));
      this.deps.book?.(pluginId, hopBytes(current, reply.ok ? reply.result : undefined));
      if (!reply.ok) return reply;
      const { location, ...response } = reply.result;
      if (response.status >= 300 && response.status < 400 && location) {
        // A redirect is a new request, decided again; 303 (and 301/302 after a POST) turn into a GET.
        const get = response.status === 303 || ((response.status === 301 || response.status === 302) && current.method === "POST");
        const crossOrigin = new URL(location).origin !== new URL(current.url).origin;
        current = {
          method: get ? "GET" : current.method,
          url: location,
          // The placed secret goes with no redirect; credentials not across origins.
          headers: current.headers.filter((h) => h.name.toLowerCase() !== secretHeader && !(crossOrigin && /^(authorization|cookie)$/i.test(h.name))),
          ...(get ? {} : current.body ? { body: current.body } : {}),
        };
        continue;
      }
      return { ok: true, result: response };
    }
    return { ok: false, code: "execution_failed", message: "Too many redirects" };
  }
}
