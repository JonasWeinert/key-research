// Settings › Agent (org.key.agent): the coding agents Key found, the permissions new threads
// start with, and how Key's own tools reach a thread.
import { useEffect, useState } from "react";
import { Button, Select } from "@key/design-system";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { ACCESS_LABEL, type Access, type ProviderStatus } from "./model";
import { defaultAccess, setDefaultAccess, type AgentApi } from "./useAgent";

export function AgentSettings({ api }: { api: Pick<AgentApi, "providers" | "installHelp"> }) {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<Access>(defaultAccess);
  useEffect(() => {
    let live = true;
    api.providers().then((list) => { if (live) setProviders(list); }, (cause: Error) => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [api]);
  return (
    <>
      <Group title="Agents" footer="Key runs the agents installed on this Mac, each with your own sign-in. Nothing is sent anywhere until you write in a thread.">
        {error && <Row label="Agents could not be checked" detail={error} />}
        {!providers && !error && <Row label="Looking for installed agents…" />}
        {providers?.map((provider) => (
          <Row
            key={provider.id}
            label={provider.label}
            detail={provider.id === "acp" ? "Any Agent Client Protocol agent; give its command when you start a thread" : provider.available ? `Version ${provider.version ?? "unknown"}${provider.path ? ` · ${provider.path}` : ""}` : provider.problem ?? "Not installed"}
          >
            {provider.install && provider.id !== "acp" && !provider.available && <Button onClick={() => void api.installHelp(provider.install!.url)}>Setup guide</Button>}
          </Row>
        ))}
      </Group>
      <Group title="New threads" footer={ACCESS_LABEL[access].detail}>
        <Row label="Permissions" detail="What the agent may do in its folder without asking">
          <Select aria-label="Permissions for new threads" value={access} onChange={(e) => { const next = e.target.value as Access; setAccess(next); setDefaultAccess(next); }}>
            {(Object.keys(ACCESS_LABEL) as Access[]).map((key) => <option key={key} value={key}>{ACCESS_LABEL[key].title}</option>)}
          </Select>
        </Row>
      </Group>
      <Group title="Key's tools" footer="Each thread gets its own connection to Key, limited to its workspace and its folder and closed when the thread stops. Running threads are listed in Settings › Local API.">
        <Row label="What the agent can use" detail="The actions that fit the view you are in: library tools in the library, document tools in a document." />
        <Row label="Changes" detail="Every change to your library or documents asks on the thread first. Moving to another view withdraws a question you have not answered." />
        <Row label="Files" detail="Only in the thread’s folder: documents and files elsewhere are refused." />
        <Row label="Open and save dialogs" detail="Always ask in Key, whatever the thread’s permissions." />
      </Group>
    </>
  );
}
