// Key's local API from Word's pane: pairing (Key asks the person to allow Key Cite) and running
// actions with the token in the paired workspace. The logic is key-cite-core.js (tested in Node);
// this keeps the token and says when Key no longer knows it.
import "../key-cite-core.js";

export interface KeyApi {
  workspaceId: string;
  run<T = any>(action: string, params?: Record<string, unknown>): Promise<T>;
}
interface Paired {
  token: string;
  workspaceId: string;
}
/** key-cite-core.js, which sets `KeyCite` on the page. */
export const core = (): any => (globalThis as any).KeyCite;

const STORE = "key-cite";
const origin = () => window.location.origin;

export function saved(): Paired | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(STORE) || "null");
    return v && typeof v.token === "string" && typeof v.workspaceId === "string" ? v : null;
  } catch {
    return null;
  }
}
export function forget(): void {
  window.localStorage.removeItem(STORE);
}

/** Asks Key to allow this add-in; resolves once the person allowed it there. */
export async function pair(code: string): Promise<Paired> {
  const paired = await core().pair(window.fetch.bind(window), origin(), "Key Cite for Word", code);
  const value = { token: paired.token, workspaceId: paired.workspaceId };
  window.localStorage.setItem(STORE, JSON.stringify(value));
  return value;
}
export const pairCode = (): string => core().pairCode();

/** Actions in the paired workspace; `onUnpaired` runs when Key no longer knows the token. */
export function keyApi(p: Paired, onUnpaired: () => void): KeyApi {
  const client = core().client(window.fetch.bind(window), origin(), p.token, p.workspaceId);
  return {
    workspaceId: p.workspaceId,
    run: async (action, params) => {
      try {
        return await client.run(action, params ?? {});
      } catch (error) {
        if ((error as { status?: number })?.status === 401) {
          forget();
          onUnpaired();
        }
        throw error;
      }
    },
  };
}
