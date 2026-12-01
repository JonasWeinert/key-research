// Settings › Command Line (org.key.cli): installs the `key` tool Key ships into a folder on
// the shell's PATH, with the Terminal commands for what Key can't do itself.
import { useEffect, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { CliInstallBridge, CliInstallStatus, CliLocation } from "./api";
import "./cli-settings.css";

/** The line that puts a folder on the PATH, for the person's shell. */
export function pathCommand(shell: string, location: CliLocation): string {
  const dir = location.label.replace(/^~\//, "$HOME/");
  if (shell === "fish") return `fish_add_path ${dir}`;
  const file = shell === "bash" ? "~/.bash_profile" : "~/.zshrc";
  return `echo 'export PATH="${dir}:$PATH"' >> ${file}`;
}

export const adminCommand = (binary: string, location: CliLocation) => `sudo ln -sf '${binary}' ${location.dir}/key`;

function Command({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [text]);
  return (
    <div className="kx-cli-command">
      <code aria-label={label}>{text}</code>
      <button className="kx-settings-button" onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
    </div>
  );
}

/** The preload's `cliInstall` bridge; the shell's Bridge type doesn't name plugins' bridges. */
const installBridge = () => (bridge() as { cliInstall?: CliInstallBridge }).cliInstall;

export default function CliSettings({ api = installBridge() }: { api?: CliInstallBridge }) {
  const [status, setStatus] = useState<CliInstallStatus>();
  const [chosen, setChosen] = useState<string>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    api?.status().then((next) => { if (live) setStatus(next); }).catch((cause) => { if (live) setError(String(cause)); });
    return () => { live = false; };
  }, [api]);
  if (!api) return <p className="kx-settings-footnote">Command-line settings are unavailable in this view.</p>;
  if (!status) return <div className="kx-cli" aria-busy="true" />;
  const run = async (action: () => Promise<CliInstallStatus>) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { setStatus(await action()); } catch (cause) { setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(cause)); } finally { setBusy(false); }
  };
  const installed = status.locations.find((location) => location.installed === "key");
  const location = status.locations.find((l) => l.dir === chosen) ?? installed ?? status.locations[0];
  const blocked = status.locations.find((l) => l.dir === location.dir && l.installed === "other");
  return (
    <div className="kx-cli">
      <Group title="Command-line tool" footer={<>The <code>key</code> command searches, adds, cites and opens your library from Terminal, and runs any action in Key. Agents can use it too.</>}>
        {!status.binary ? (
          <Row label="Not included in this build" detail="Build it with cargo build --manifest-path plugins/org.key.cli/crates/key-cli/Cargo.toml, or install a release of Key." />
        ) : (
          <>
            <Row
              label={installed ? <>Installed<span className="kx-cli-state kx-cli-live">{installed.label}/key</span></> : "Not installed"}
              detail={installed ? "Type key in Terminal to use it." : "Add a key command to Terminal."}
            >
              {installed ? (
                <button className="kx-settings-button" disabled={busy} onClick={() => void run(() => api.uninstall(installed.dir))}>Uninstall</button>
              ) : (
                <button className="kx-settings-button kx-settings-primary" disabled={busy || !location.writable || !!blocked} onClick={() => void run(() => api.install(location.dir))}>Install Command-Line Tool</button>
              )}
            </Row>
            {!installed && (
              <Row label="Location" detail={location.dir.startsWith("/usr/") ? "For everyone on this Mac." : "Just for you; needs no password."}>
                <select aria-label="Install location" className="kx-settings-select" value={location.dir} disabled={busy} onChange={(event) => setChosen(event.target.value)}>
                  {status.locations.map((l) => <option key={l.dir} value={l.dir}>{l.label}</option>)}
                </select>
              </Row>
            )}
          </>
        )}
        {error && <p role="alert" className="kx-cli-error">{error}</p>}
      </Group>

      {status.binary && !installed && blocked && (
        <Group title="Another key is there" footer={`${blocked.dir}/key is another program${blocked.target ? ` (${blocked.target})` : ""}. Choose the other location, or remove it in Terminal first.`}>
          <Command label="Remove command" text={`rm ${blocked.dir}/key`} />
        </Group>
      )}
      {status.binary && !installed && !blocked && !location.writable && (
        <Group title="Needs an administrator" footer="Key can't write to this folder. Run this in Terminal; it asks for your password.">
          <Command label="Install command" text={adminCommand(status.binary, location)} />
        </Group>
      )}
      {installed?.onPath === false && (
        <Group title={`${installed.label} isn't on your PATH yet`} footer="Run this once in Terminal, then open a new Terminal window.">
          <Command label="PATH command" text={pathCommand(status.shell, installed)} />
        </Group>
      )}

      {status.binary && (
        <Group title="Get started" footer={<>Pairing asks you here in Key, with a code to compare. See all commands with <code>key --help</code>.</>}>
          <Row label="Pair with Key" detail="Choose read only or read and write, and which workspaces.">
            <code className="kx-cli-inline">key login</code>
          </Row>
          <Row label="Search your library">
            <code className="kx-cli-inline">key search "sleep and memory"</code>
          </Row>
          <Row label="Connect an agent" detail="Prints an MCP server entry for Claude and other agents.">
            <code className="kx-cli-inline">key mcp --print-config</code>
          </Row>
        </Group>
      )}
    </div>
  );
}
