// A thin client for Key's local API (docs/api/README.md): finding Key, pairing, the workspace,
// `run(name, params)`, server-sent events, and a typed method for every action, by namespace.
// No dependencies: Node 18+ (fetch) or a browser extension page that may reach 127.0.0.1.
import { ACTIONS, bindActions } from "./actions.js";

export const DEFAULT_URL = "http://127.0.0.1:47616";

/** An answer from Key that is not a result: `code` is Key's, `status` the HTTP status. */
export class KeyApiError extends Error {
  constructor(code, message, status = 0, action) {
    super(`${code}: ${message}`);
    this.name = "KeyApiError";
    Object.assign(this, { code, status, action });
  }
}

const env = (name) => (typeof process !== "undefined" ? process.env?.[name] : undefined);

/** `KEY_API_URL`, else the connection file Key writes while its API listens (Node), else the default. */
export async function findUrl() {
  if (env("KEY_API_URL")) return env("KEY_API_URL").replace(/\/$/, "");
  try {
    const [{ readFile }, { homedir, platform }, { join }] = await Promise.all([import("node:fs/promises"), import("node:os"), import("node:path")]);
    const data = env("KEY_USER_DATA") ?? (platform() === "darwin" ? join(homedir(), "Library", "Application Support", "Key") : platform() === "win32" ? join(env("APPDATA") ?? homedir(), "Key") : join(env("XDG_CONFIG_HOME") ?? join(homedir(), ".config"), "Key"));
    const connection = JSON.parse(await readFile(join(data, "plugins", "org.key.api", "connection.json"), "utf8"));
    return String(connection.url).replace(/\/$/, "");
  } catch {
    return DEFAULT_URL;
  }
}

export class KeyClient {
  /** `token` defaults to KEY_API_TOKEN, `workspaceId` to KEY_WORKSPACE (an id or a name), else the
   *  first workspace the token may use. Use `KeyClient.connect()` to find Key's address. */
  constructor(options = {}) {
    const { url = DEFAULT_URL, token = env("KEY_API_TOKEN"), workspaceId, fetch: fetcher = globalThis.fetch } = options;
    this.url = url.replace(/\/$/, "");
    this.token = token;
    this.fetch = fetcher;
    // An id given in code is used as is; a name (or none) is looked up once in the session.
    this._workspace = workspaceId ?? env("KEY_WORKSPACE");
    this._resolved = Boolean(workspaceId);
    Object.assign(this, bindActions((name, params) => this.run(name, params)));
  }

  static async connect(options = {}) {
    return new KeyClient({ ...options, url: options.url ?? (await findUrl()) });
  }

  async request(method, path, { body, query, auth = true, signal, headers = {} } = {}) {
    const url = `${this.url}${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
    if (auth && !this.token) throw new KeyApiError("unauthorized", "No token: pair with client.pair() or set KEY_API_TOKEN");
    let response;
    try {
      response = await this.fetch(url, { method, signal, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(auth ? { Authorization: `Bearer ${this.token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      throw new KeyApiError("unreachable", `Key does not answer at ${this.url}: is it open with its local API on? (${e?.message ?? e})`);
    }
    if (headers.Accept === "text/event-stream" && response.ok) return response;
    const text = await response.text();
    const answer = text ? JSON.parse(text) : null;
    if (!response.ok) throw new KeyApiError(answer?.error?.code ?? "http_error", answer?.error?.message ?? (text || response.statusText), response.status, answer?.error?.action);
    return answer;
  }

  /** The app and its API version (no token needed). */
  info() {
    return this.request("GET", "/v1/info", { auth: false });
  }

  /** Asks the person at Key to allow this client and waits for their answer; keeps and answers
   *  the token (store it: Key shows it once). `showCode` gets the code Key will show. */
  async pair(name, { readOnly = false, workspace, code, showCode = (c) => console.log(`Key asks to allow this client; check that it shows the code ${c}`) } = {}) {
    const n = () => String(Math.floor(Math.random() * 1000)).padStart(3, "0");
    code ??= `${n()}-${n()}`;
    showCode(code);
    const answer = await this.request("POST", "/v1/pair", { auth: false, body: { name, code, readOnly, ...(workspace ? { workspace } : {}) } });
    this.token = answer.token;
    if (answer.workspaceId && !this._workspace) [this._workspace, this._resolved] = [answer.workspaceId, true];
    return answer.token;
  }

  /** This client's grant and the workspaces it may use. */
  session() {
    return this.request("GET", "/v1/session");
  }

  /** Revokes this client in Key. */
  async logout() {
    await this.request("DELETE", "/v1/session");
    this.token = undefined;
  }

  /** The workspace calls act in, looked up once in the session when given by name or not at all. */
  async workspaceId() {
    if (!this._resolved) {
      const { workspaces = [] } = await this.session();
      const match = this._workspace ? workspaces.find((w) => w.id === this._workspace || w.name === this._workspace) : workspaces[0];
      if (!this._workspace && !match) throw new KeyApiError("no_workspace", "This client may use no workspace");
      if (match) this._workspace = match.id;
      this._resolved = true;
    }
    return this._workspace;
  }

  /** The actions this client may call, with their schemas. */
  async actions() {
    return this.request("GET", "/v1/actions", { query: { workspaceId: await this.workspaceId() } });
  }

  /** Runs an action and answers its result; throws KeyApiError for Key's errors. */
  async run(name, params = {}) {
    const workspaceId = await this.workspaceId();
    const body = Object.fromEntries(Object.entries(params ?? {}).filter(([, v]) => v !== undefined));
    if (ACTIONS[name] && body.workspaceId === undefined) body.workspaceId = workspaceId;
    const answer = await this.request("POST", `/v1/actions/${name}`, { body, query: { workspaceId } });
    if (!answer?.ok) throw new KeyApiError(answer?.error?.code ?? "execution_failed", answer?.error?.message ?? "The action failed", 0, answer?.error?.action ?? name);
    return answer.result;
  }

  /** Key's server-sent events for the workspace: `{event, id, data}` with `change`
   *  (`{workspaceId, name}`) and `action-result`. Resume with the last `id` as `lastEventId`, or
   *  a kernel cursor `k<seq>` as `cursor`. Stop with an AbortSignal or by leaving the loop. */
  async *events({ cursor, lastEventId, signal } = {}) {
    const query = { workspaceId: await this.workspaceId(), ...(cursor ? { cursor } : {}) };
    const response = await this.request("GET", "/v1/events", { query, signal, headers: { Accept: "text/event-stream", ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}) } });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let event = {};
    let data = [];
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end).replace(/\r$/, "");
          buffer = buffer.slice(end + 1);
          if (!line) {
            if (data.length) {
              const text = data.join("\n");
              let parsed = text;
              try {
                parsed = JSON.parse(text);
              } catch {}
              yield { event: event.event ?? "message", ...(event.id !== undefined ? { id: event.id } : {}), data: parsed };
            }
            event = {};
            data = [];
          } else if (!line.startsWith(":")) {
            const at = line.indexOf(":");
            const field = at < 0 ? line : line.slice(0, at);
            const v = at < 0 ? "" : line.slice(at + 1).replace(/^ /, "");
            if (field === "data") data.push(v);
            else if (field === "event" || field === "id") event[field] = v;
          }
        }
      }
    } finally {
      reader.cancel().catch(() => {});
    }
  }
}

export { ACTIONS };
