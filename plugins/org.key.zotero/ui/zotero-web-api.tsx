// The Zotero Web API route (key-zotero `webapi.rs`): the key is entered here and kept in Key's
// secret store (`services_set_key`, id "zotero"); windows only ever learn whether a key is set.
// The host reads zotero.org with it, lists the libraries the key may read, and syncs the one
// chosen. One route at a time: choosing the Web API turns the Key Sync plugin's sync off.
import { useEffect, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke, ZoteroConnection, ZoteroOptions, ZoteroReport } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export type Route = "plugin" | "webApi";

export interface WebLibrary {
  kind: "user" | "group";
  id: number;
  name: string;
  editable: boolean;
}
export interface WebProbe {
  connection?: ZoteroConnection | null;
  message?: string | null;
  userID?: number | null;
  username?: string | null;
  libraries: WebLibrary[];
}
export interface WebStatus {
  configured: boolean;
  paused: boolean;
  connection?: ZoteroConnection | null;
  message?: string | null;
  checkedAt?: number | null;
  syncedAt?: number | null;
  userID?: number | null;
  username?: string | null;
  library?: WebLibrary | null;
  options?: ZoteroOptions | null;
  libraryVersion?: number | null;
  items: number;
  report?: ZoteroReport | null;
  writeBack?: "on" | "read-only" | null;
  pushPending?: boolean;
  waitUntil?: number | null;
  hasKey: boolean;
}

const message = (e: unknown) => String(e).replace(/^Error: /, "");
export const libraryValue = (l: Pick<WebLibrary, "kind" | "id">) => `${l.kind}:${l.id}`;

/** Saves the key in Key's secret store; the hosts are told it at once. */
export async function saveWebKey(invoke: Invoke, key: string) {
  await invoke("services_set_key", { id: "zotero", key: key.trim() });
}

export function webProbe(workspaceId: string) {
  return (libraryAction("library.zotero.webApi.probe", { workspaceId }) as Promise<WebProbe>).catch((e): WebProbe => ({ connection: "error", message: message(e), libraries: [] }));
}

export function webStatus(workspaceId: string) {
  return (libraryAction("library.zotero.webApi.status", { workspaceId }) as Promise<WebStatus>).catch(() => undefined);
}

/** Which way the sheet syncs: through the Key Sync plugin, or through zotero.org. */
export function RouteChoice({ route, onChange, disabled }: { route: Route; onChange: (route: Route) => void; disabled?: boolean }) {
  return (
    <div className="kx-zotero-route" role="radiogroup" aria-label="How Key reaches Zotero">
      <label>
        <input type="radio" name="kx-zotero-route" checked={route === "plugin"} disabled={disabled} onChange={() => onChange("plugin")} />
        <span>
          <strong>Key Sync plugin</strong>
          <small>Live, through Zotero on this Mac. Works offline and without a Zotero account.</small>
        </span>
      </label>
      <label>
        <input type="radio" name="kx-zotero-route" checked={route === "webApi"} disabled={disabled} onChange={() => onChange("webApi")} />
        <span>
          <strong>Zotero Web API</strong>
          <small>Through zotero.org with an API key. Needs Zotero's own sync turned on; group libraries too.</small>
        </span>
      </label>
    </div>
  );
}

/** Enter the key, check it, and pick the library. */
export function WebApiPanel({
  invoke,
  workspaceId,
  probe,
  onProbe,
  library,
  onLibrary,
}: {
  invoke: Invoke;
  workspaceId: string;
  probe?: WebProbe;
  onProbe: (probe: WebProbe) => void;
  library?: string;
  onLibrary: (value: string) => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const check = async (given?: string) => {
    setBusy(true);
    setError("");
    try {
      if (given) await saveWebKey(invoke, given);
      onProbe(await webProbe(workspaceId));
      setKey("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!probe) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
  const ok = probe?.connection === "ok";
  return (
    <div className={`kx-zotero-plugin${ok ? " kx-zotero-plugin-ok" : ""}`} role="status" aria-live="polite">
      {ok ? (
        <>
          <Icon name="check" size={13} />
          <span>Connected to zotero.org{probe?.username ? ` as ${probe.username}` : ""}</span>
          {probe!.libraries.length > 0 && (
            <select className="kx-zotero-library" aria-label="Zotero library" value={library ?? libraryValue(probe!.libraries[0])} onChange={(e) => onLibrary(e.target.value)}>
              {probe!.libraries.map((l) => (
                <option key={libraryValue(l)} value={libraryValue(l)}>
                  {l.name}
                  {l.editable ? "" : " (read only)"}
                </option>
              ))}
            </select>
          )}
        </>
      ) : (
        <>
          <span className="kx-zotero-plugin-icon">
            <Icon name="sync" size={16} />
          </span>
          <div className="kx-zotero-plugin-text">
            <strong>{probe === undefined ? "Checking the key…" : "Add your Zotero API key"}</strong>
            <span>{probe?.connection === "unpaired" || probe === undefined ? "Create one at zotero.org/settings/keys. Allow library access, and write access to send changes back." : probe?.message}</span>
            <div className="kx-zotero-token">
              <input type="password" aria-label="Zotero API key" placeholder="API key" spellCheck={false} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && void check(key)} />
              <button className="kx-settings-button" disabled={busy || !key.trim()} onClick={() => void check(key)}>
                {busy ? "Checking…" : "Save and check"}
              </button>
            </div>
            {error && <span className="kx-inline-error">{error}</span>}
          </div>
        </>
      )}
    </div>
  );
}

/** The library chosen in the panel, from its select value. */
export function chosenLibrary(probe: WebProbe | undefined, value: string | undefined): WebLibrary | undefined {
  if (!probe?.libraries.length) return undefined;
  return probe.libraries.find((l) => libraryValue(l) === value) ?? probe.libraries[0];
}
