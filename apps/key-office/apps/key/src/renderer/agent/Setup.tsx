import { useState } from "react";
import { List, ListRow } from "@key/design-system";
import { Icon } from "../icons";
import { ACCESS_LABEL, type Access, type ProviderId, type ProviderStatus } from "./model";
import { defaultAccess } from "./useAgent";

/** Choosing the agent for a new thread: the user's installed tools, how to install the others. */
export function Setup({ providers, onStart, onHelp, compact }: {
  providers: ProviderStatus[] | null;
  onStart: (provider: ProviderId, access: Access, options: { command?: string[] }) => void;
  onHelp: (url: string) => void;
  compact?: boolean;
}) {
  const [access, setAccess] = useState<Access>(defaultAccess);
  const [command, setCommand] = useState("");
  if (!providers) {
    return <div className="kx-agent-setup" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="kx-agent-skeleton" />)}</div>;
  }
  const installed = providers.filter((p) => p.available && p.id !== "acp");
  return (
    <div className={`kx-agent-setup${compact ? " is-compact" : ""}`}>
      <div className="kx-agent-empty">
        <span className="kx-agent-empty-tile"><Icon name="sparkle" size={20} /></span>
        <h2>Start a thread</h2>
        <p>{installed.length ? "The agent runs with your own sign-in and sees what this window shows." : "Key runs the coding agents you have installed. Install one to begin."}</p>
      </div>
      <List separators className="kx-agent-group" role="list" aria-label="Agents">
        {providers.map((provider) => (
          <ListRow
            key={provider.id}
            className="kx-agent-provider"
            role="listitem"
            detail={
              <>
                <span className="kx-agent-provider-meta">
                  {provider.id === "acp" ? "Any Agent Client Protocol agent" : provider.available ? `Version ${provider.version}` : provider.problem ?? "Not installed"}
                </span>
                {provider.install && provider.id !== "acp" && (
                  <span className="kx-agent-provider-install">
                    {provider.install.command && <code>{provider.install.command}</code>}
                    <button className="kx-agent-link" onClick={() => onHelp(provider.install!.url)}>Setup guide</button>
                  </span>
                )}
                {provider.id === "acp" && (
                  <input className="kx-agent-field" aria-label="ACP agent command" placeholder="Command, e.g. gemini --experimental-acp" value={command} onChange={(e) => setCommand(e.target.value)} />
                )}
              </>
            }
            trailing={
              <button
                className={`kx-agent-button${provider.id !== "acp" && provider.available ? " is-primary" : ""}`}
                disabled={!provider.available || (provider.id === "acp" && !command.trim())}
                onClick={() => onStart(provider.id, access, provider.id === "acp" ? { command: command.trim().split(/\s+/) } : {})}
              >
                New thread
              </button>
            }
          >
            <span className="kx-agent-provider-name">{provider.label}</span>
          </ListRow>
        ))}
      </List>
      <fieldset className="kx-agent-access">
        <legend>Permissions</legend>
        <div className="kx-agent-segmented" role="radiogroup" aria-label="Permissions">
          {(Object.keys(ACCESS_LABEL) as Access[]).map((key) => (
            <button key={key} role="radio" aria-checked={access === key} className={access === key ? "is-on" : ""} onClick={() => setAccess(key)}>{ACCESS_LABEL[key].title}</button>
          ))}
        </div>
        <p>{ACCESS_LABEL[access].detail}</p>
      </fieldset>
    </div>
  );
}
