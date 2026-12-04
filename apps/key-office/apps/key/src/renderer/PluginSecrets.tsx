// Settings › Plugins › a plugin › Secrets: the API keys a plugin with the `secrets` permission
// uses through the kernel (kernel.secrets per plugin, sealed). The person adds, replaces and
// removes them here; the plugin only learns whether one is set and names it in its requests,
// which the kernel fills in. The page sees names and hints, never values (main/kernel/ipc.ts).
import { useEffect, useState } from "react";
import { Group, Row } from "./Settings";
import "./service-keys.css";

export interface PluginSecretInfo { name: string; hint: string; updatedAt: number }
export interface PluginSecretsBridge {
  pluginSecrets(pluginId: string): Promise<PluginSecretInfo[]>;
  setPluginSecret(pluginId: string, name: string, value: string): Promise<PluginSecretInfo[]>;
}

export function pluginSecretsBridge(): PluginSecretsBridge | undefined {
  const key = (globalThis as { key?: Partial<PluginSecretsBridge> }).key;
  return typeof key?.pluginSecrets === "function" && typeof key.setPluginSecret === "function" ? (key as PluginSecretsBridge) : undefined;
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,47}$/;

export function PluginSecrets({ pluginId, pluginName, bridge = pluginSecretsBridge() }: { pluginId: string; pluginName: string; bridge?: PluginSecretsBridge }) {
  const [secrets, setSecrets] = useState<PluginSecretInfo[]>();
  const [name, setName] = useState(""), [value, setValue] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    bridge?.pluginSecrets(pluginId).then((s) => { if (live) setSecrets(s); }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
  }, [bridge, pluginId]);
  if (!bridge) return null;
  const set = async (secret: string, text: string) => {
    setBusy(true); setError("");
    try {
      setSecrets(await bridge.setPluginSecret(pluginId, secret, text));
      setName(""); setValue("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  };
  const valid = NAME.test(name.trim()) && value.trim().length > 0;
  return (
    <Group title="Secrets" footer={`${pluginName} can check whether a secret is set and use it in requests to the sites it declares. It never reads the value.`}>
      {secrets && !secrets.length && <Row label="None set" detail="Add the key the plugin's instructions name." />}
      {(secrets ?? []).map((s) => (
        <Row key={s.name} label={s.name} detail={`Ends in ${s.hint}`}>
          <button className="kx-settings-button" disabled={busy} aria-label={`Remove ${s.name}`} onClick={() => void set(s.name, "")}>Remove</button>
        </Row>
      ))}
      <div className="kx-settings-row kx-service-edit">
        <input className="kx-settings-select kx-service-input" aria-label="Secret name" placeholder="Name, such as api-key" autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="kx-settings-select kx-service-input" type="password" aria-label="Secret value" placeholder="Paste the value" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && valid && void set(name.trim(), value)} />
        <button className="kx-settings-button" disabled={!valid || busy} onClick={() => void set(name.trim(), value)}>Save</button>
      </div>
      {error && <p className="kx-plugins-failure" role="alert">{error}</p>}
    </Group>
  );
}
