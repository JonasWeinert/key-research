import type { KeyActions } from "./actions.js";
export * from "./actions.js";

export declare const DEFAULT_URL: string;
export declare function findUrl(): Promise<string>;

export declare class KeyApiError extends Error {
  code: string;
  status: number;
  action?: string;
  constructor(code: string, message: string, status?: number, action?: string);
}

export interface KeyEvent {
  event: "change" | "action-result" | string;
  id?: string;
  data: unknown;
}

export interface KeyClientOptions {
  url?: string;
  token?: string;
  /** An id, or a workspace's name. */
  workspaceId?: string;
  fetch?: typeof fetch;
}

export interface KeyClient extends KeyActions {}
export declare class KeyClient {
  constructor(options?: KeyClientOptions);
  static connect(options?: KeyClientOptions): Promise<KeyClient>;
  url: string;
  token?: string;
  info(): Promise<{ name: string; version: string; api: number; pairing: unknown }>;
  pair(name: string, options?: { readOnly?: boolean; workspace?: string; code?: string; showCode?: (code: string) => void }): Promise<string>;
  session(): Promise<{ client: unknown; workspaces: { id: string; name: string }[]; app: { version: string } }>;
  logout(): Promise<void>;
  workspaceId(): Promise<string>;
  actions(): Promise<{ version: 1; actions: unknown[] }>;
  run(name: string, params?: Record<string, unknown>): Promise<unknown>;
  events(options?: { cursor?: string; lastEventId?: string; signal?: AbortSignal }): AsyncGenerator<KeyEvent>;
}
