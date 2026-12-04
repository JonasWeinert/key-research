// Settings › Plugins › Site access: the web sites the person allowed plugins to read and act on
// through the browser add-on (asked on first use, kept by the kernel in `site-grants.json`), and
// withdrawing one site or all of a plugin's. Main answers `key:kernel-site-grants` and
// `key:kernel-site-revoke` (main/kernel/ipc.ts) from the kernel's `browser.sites` and
// `browser.revoke`; the next use on a withdrawn site asks again.
import { useEffect, useState } from "react";
import { Group, Row } from "./Settings";

export type SiteGrants = Record<string, string[]>;
export interface SiteAccessBridge {
  siteGrants(): Promise<SiteGrants>;
  revokeSiteGrant(pluginId: string, site?: string): Promise<SiteGrants>;
}

/** The kernel through main, when this window has it. */
export function siteAccessBridge(): SiteAccessBridge | undefined {
  const key = (globalThis as { key?: Partial<SiteAccessBridge> }).key;
  return typeof key?.siteGrants === "function" && typeof key.revokeSiteGrant === "function" ? (key as SiteAccessBridge) : undefined;
}

const host = (origin: string) => origin.replace(/^https?:\/\//, "");

/** Every plugin's allowed sites, or one plugin's (`pluginId`, on its own page). Shows nothing
 *  without the kernel; on a plugin's page, nothing when it has no sites. */
export function SiteAccess({ pluginId, nameOf: known, bridge = siteAccessBridge() }: { pluginId?: string; nameOf: (id: string) => string; bridge?: SiteAccessBridge }) {
  const [grants, setGrants] = useState<SiteGrants>();
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    bridge?.siteGrants().then((g) => { if (live) setGrants(g); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    // Installed and WASM plugins are named by the kernel's list.
    const list = (globalThis as { key?: { kernelPlugins?(): Promise<{ plugins: { id: string; name: string }[] }> } }).key?.kernelPlugins;
    if (bridge && list) void list().then(({ plugins }) => { if (live) setNames(Object.fromEntries(plugins.map((p) => [p.id, p.name]))); }).catch(() => undefined);
    return () => { live = false; };
  }, [bridge]);
  const nameOf = (id: string) => { const n = known(id); return n === id ? names[id] ?? id : n; };
  if (!bridge) return null;
  const withdraw = async (plugin: string, site?: string) => {
    setBusy(true); setError("");
    try { setGrants(await bridge.revokeSiteGrant(plugin, site)); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const plugins = Object.keys(grants ?? {}).filter((id) => !pluginId || id === pluginId).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  if (pluginId && !plugins.length && !error) return null;
  return (
    <Group title="Site access" footer="Plugins read and act on these sites through Key's browser add-on. A withdrawn site is asked for again on its next use.">
      {grants && !plugins.length && <Row label="No sites" detail="No plugin has been allowed on a web site." />}
      {plugins.map((id) => {
        const sites = grants![id];
        return (
          <div key={id} className="kx-plugins-sites" role="group" aria-label={`Sites of ${nameOf(id)}`}>
            {!pluginId && (
              <Row label={nameOf(id)} detail={`${sites.length} ${sites.length === 1 ? "site" : "sites"}`}>
                {sites.length > 1 && <button className="kx-settings-button" disabled={busy} aria-label={`Withdraw all sites of ${nameOf(id)}`} onClick={() => void withdraw(id)}>Withdraw All</button>}
              </Row>
            )}
            {sites.map((site) => (
              <Row key={site} label={host(site)} detail={site}>
                <button className="kx-settings-button" disabled={busy} aria-label={`Withdraw ${host(site)} from ${nameOf(id)}`} onClick={() => void withdraw(id, site)}>Withdraw</button>
              </Row>
            ))}
            {pluginId && sites.length > 1 && (
              <Row label="All sites" detail={`${nameOf(id)} asks again on each site.`}>
                <button className="kx-settings-button" disabled={busy} aria-label={`Withdraw all sites of ${nameOf(id)}`} onClick={() => void withdraw(id)}>Withdraw All</button>
              </Row>
            )}
          </div>
        );
      })}
      {error && <p className="kx-plugins-failure" role="alert">{error}</p>}
    </Group>
  );
}
