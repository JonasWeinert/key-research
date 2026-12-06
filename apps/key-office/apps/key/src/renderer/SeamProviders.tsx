// Settings › Plugins › a plugin's page › Provides: the `single` seams the plugin offers beside
// another provider (a transcriber beside Key's own), and picking which one Key uses (M2). Main
// answers `key:kernel-seams` and `key:kernel-seam-choose` (main/kernel/ipc.ts) from the kernel's
// `seams.list` and `seams.choose`; once picked, calls to the seam's actions (`media.transcribe*`)
// run as the plugin's own. The kernel keeps the pick while the plugin is off, and Key's own
// provider answers meanwhile, saying why.
import { useEffect, useState } from "react";
import { Group, Row } from "./Settings";
import { seamWords } from "./plugin-permissions";
import type { SeamInfo } from "../shared/kernel";

export interface SeamProvidersBridge {
  kernelSeams(): Promise<SeamInfo[]>;
  chooseSeamProvider(seam: string, plugin: string): Promise<SeamInfo[]>;
}

/** The kernel through main, when this window has it. */
export function seamProvidersBridge(): SeamProvidersBridge | undefined {
  const key = (globalThis as { key?: Partial<SeamProvidersBridge> }).key;
  return typeof key?.kernelSeams === "function" && typeof key.chooseSeamProvider === "function" ? (key as SeamProvidersBridge) : undefined;
}

/** Key's own provider of a seam: the first of Key's plugins among its providers. */
const ownProvider = (s: SeamInfo) => s.providers.find((p) => p.plugin.startsWith("org.key."))?.plugin ?? s.providers[0]?.plugin;
/** The provider answering now: the pick while it is on, else Key's own. */
export const activeProvider = (s: SeamInfo) => (s.chosen && s.providers.some((p) => p.plugin === s.chosen) ? s.chosen : ownProvider(s));
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The seams `pluginId` offers that have another provider to pick instead; nothing otherwise. */
export function SeamProviders({ pluginId, nameOf, bridge = seamProvidersBridge() }: { pluginId: string; nameOf: (id: string) => string; bridge?: SeamProvidersBridge }) {
  const [seams, setSeams] = useState<SeamInfo[]>();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    bridge?.kernelSeams().then((list) => { if (live) setSeams(list); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [bridge]);
  if (!bridge) return null;
  const offered = (seams ?? []).filter((s) => s.cardinality === "single" && !s.sealed && s.providers.length > 1 && s.providers.some((p) => p.plugin === pluginId));
  if (!offered.length && !error) return null;
  const choose = async (seam: string, plugin: string) => {
    setBusy(true); setError("");
    try { setSeams(await bridge.chooseSeamProvider(seam, plugin)); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  return (
    <Group title="Provides" footer={error || "Key uses one provider for each of these. The one you pick answers every call; while it is off, Key's own answers."}>
      {offered.map((s) => {
        const active = activeProvider(s);
        const own = ownProvider(s);
        const mine = active === pluginId;
        return (
          <Row key={s.seam} label={sentence(seamWords(s.seam))} detail={mine ? `Key uses ${nameOf(pluginId)}.` : `Key uses ${nameOf(active ?? s.seam)}.`}>
            {mine ? (
              own && own !== pluginId && <button className="kx-settings-button" disabled={busy} onClick={() => void choose(s.seam, own)}>Use {nameOf(own)}</button>
            ) : (
              <button className="kx-settings-button" disabled={busy} onClick={() => void choose(s.seam, pluginId)}>Use This Plugin</button>
            )}
          </Row>
        );
      })}
    </Group>
  );
}
