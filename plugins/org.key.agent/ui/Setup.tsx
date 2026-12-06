// Setting up an agent: what Key found on this Mac, and for each agent that is missing or
// signed out, the steps with commands to copy, then "Check again".
import { useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { CopyButton } from "./markdown";
import type { ProviderId, ProviderStatus } from "./model";
import { PROVIDER_BLURB } from "./models";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

const ACP_KEY = "key.agent.acp.command";
/** The ACP agent's command line, as the user gave it (Setup's ACP card). */
export function acpCommand(): string[] {
  try { return (localStorage.getItem(ACP_KEY) ?? "").trim().split(/\s+/).filter(Boolean); } catch { return []; }
}

function AcpCommand() {
  const [value, setValue] = useState(() => { try { return localStorage.getItem(ACP_KEY) ?? ""; } catch { return ""; } });
  return (
    <label className="kx-agent-field-row">
      <span>Command</span>
      <input className="kx-agent-field" value={value} placeholder="gemini --experimental-acp" spellCheck={false}
        onChange={(e) => { setValue(e.target.value); try { localStorage.setItem(ACP_KEY, e.target.value); } catch { /* private mode */ } }} />
    </label>
  );
}

const SIGN_IN: Partial<Record<ProviderId, { command: string; text: string }>> = {
  codex: { command: "codex login", text: "Sign in with your ChatGPT account or an API key" },
  claude: { command: "claude", text: "Run it once and sign in with your Claude account (type /login if it doesn’t ask)" },
};

function Command({ command }: { command: string }) {
  return (
    <div className="kx-agent-command">
      <code>{command}</code>
      <CopyButton text={command} label="Copy command" />
    </div>
  );
}

function ProviderCard({ provider, onHelp, focus }: { provider: ProviderStatus; onHelp: (url: string) => void; focus?: boolean }) {
  const signIn = SIGN_IN[provider.id];
  const installed = provider.available;
  const signedOut = installed && provider.problem;
  return (
    <section className={`kx-agent-provider-card${focus ? " is-focus" : ""}`} aria-label={provider.label}>
      <header>
        <span className="kx-agent-provider-name">{provider.label}</span>
        <span className="kx-agent-provider-blurb">{PROVIDER_BLURB[provider.id]}</span>
        <span className="kx-agent-spring" />
        <span className={`kx-agent-badge${installed && !signedOut ? " is-ok" : ""}`}>
          {installed ? (signedOut ? "Needs sign-in" : provider.version ? `Ready · v${provider.version}` : "Ready") : provider.id === "acp" ? "Any agent" : "Not installed"}
        </span>
      </header>
      {provider.id === "acp" ? (
        <>
          <p className="kx-agent-provider-note">Agents that speak the Agent Client Protocol (Gemini CLI, Goose and others) run with the command you give here.</p>
          <AcpCommand />
        </>
      ) : !installed || signedOut ? (
        <ol className="kx-agent-steps">
          {!installed && (
            <li>
              <span>Install {provider.label} in Terminal</span>
              {provider.install?.command && <Command command={provider.install.command} />}
            </li>
          )}
          {signIn && (
            <li>
              <span>{signIn.text}</span>
              <Command command={signIn.command} />
            </li>
          )}
          <li><span>Come back here and choose Check again</span></li>
        </ol>
      ) : (
        <p className="kx-agent-provider-note">{provider.path ? `Found at ${provider.path.replace(/^\/Users\/[^/]+/, "~")}` : "Installed"}</p>
      )}
      {signedOut && <p className="kx-agent-provider-problem"><Icon name="warning" size={12} />{provider.problem}</p>}
      {provider.install?.url && (!installed || provider.id === "acp") && (
        <button type="button" className="kx-agent-link" onClick={() => onHelp(provider.install!.url)}>
          {provider.id === "acp" ? "Agents that work with Key" : "Setup guide"} <Icon name="external" size={12} />
        </button>
      )}
    </section>
  );
}

export function Setup({ providers, onHelp, onCheck, focus, onClose }: {
  providers: ProviderStatus[] | null; onHelp: (url: string) => void; onCheck: () => Promise<unknown>; focus?: ProviderId | null; onClose?: () => void;
}) {
  const [checking, setChecking] = useState(false);
  if (!providers) return <div className="kx-agent-setup" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="kx-agent-skeleton" />)}</div>;
  const ready = providers.some((p) => p.available && p.id !== "acp" && !p.problem);
  const shown = focus ? providers.filter((p) => p.id === focus) : providers;
  return (
    <div className="kx-agent-setup">
      <div className="kx-agent-empty">
        <span className="kx-agent-empty-tile"><Icon name="sparkle" size={20} /></span>
        <h2>{focus ? `Set up ${providers.find((p) => p.id === focus)?.label}` : ready ? "Your agents" : "Set up an agent"}</h2>
        <p>Key runs the coding agents installed on this Mac, with your own sign-in. Nothing is sent anywhere until you write in a thread.</p>
      </div>
      <div className="kx-agent-provider-cards">
        {shown.map((provider) => <ProviderCard key={provider.id} provider={provider} onHelp={onHelp} focus={provider.id === focus} />)}
      </div>
      <div className="kx-agent-setup-actions">
        {onClose && <button type="button" className="kx-agent-button" onClick={onClose}>Done</button>}
        <button type="button" className="kx-agent-button is-primary" disabled={checking}
          onClick={() => { setChecking(true); void onCheck().finally(() => setChecking(false)); }}>
          {checking ? <><Waiting size={12} className="kx-agent-spinner is-inline" />Checking…</> : "Check again"}
        </button>
      </div>
    </div>
  );
}
