// Settings › MS Word and LibreOffice: Key Cite, the add-in Key installs into Word and LibreOffice
// (main/addins.ts): whether it is there, and Install or Update, which open Key's own sheets
// (addins.setup: what it does, the install, then the app's restart). The add-in connects through
// the local API, where its access is listed with the other clients.
import { useCallback, useEffect, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

type AddinApp = "word" | "libreoffice";
interface AddinStatus {
  app: string;
  state: "no-app" | "not-installed" | "outdated" | "pending" | "installed" | "disabled" | "incompatible";
  running?: boolean;
  installedVersion?: string | null;
  bundledVersion?: string | null;
  localApi?: { enabled?: boolean; port?: number };
}

const APPS: { app: AddinApp; title: string; name: string; footer: string }[] = [
  { app: "word", title: "Microsoft Word", name: "Word", footer: "Word gets a Key tab on its ribbon the next time it starts. Key offers to restart Word for you, and Word asks to save first." },
  { app: "libreoffice", title: "LibreOffice", name: "LibreOffice", footer: "Works in LibreOffice Writer. LibreOffice has to restart once after installing." },
];

/** The add-in's state in plain words, and whether that is good news. */
function describe(status: AddinStatus | undefined, name: string): { text: string; badge: string; ok?: boolean; action?: string } {
  if (!status) return { text: "Checking…", badge: "" };
  const version = status.installedVersion ? `Version ${status.installedVersion}` : "";
  switch (status.state) {
    case "no-app":
      return { text: `${name} was not found on this Mac.`, badge: "Not found" };
    case "not-installed":
      return { text: "Not installed.", badge: "Not installed", action: "Install…" };
    case "outdated":
      return { text: `${version || "An older version"} is installed. Key has ${status.bundledVersion ? `version ${status.bundledVersion}` : "a newer one"}.`, badge: "Update ready", action: "Update…" };
    case "pending":
      return { text: `Installed. It appears in ${name} the next time ${name} starts.`, badge: "Restart needed", action: status.running ? `Restart ${name}…` : undefined };
    case "disabled":
      return { text: `${version ? `${version}. ` : ""}Turned off in ${name}. Turn it on in ${name}'s add-ins.`, badge: "Turned off" };
    case "incompatible":
      return { text: `${version ? `${version}. ` : ""}This ${name} is too old or too new for the add-in.`, badge: "Does not fit" };
    default:
      return { text: version || "Installed.", badge: "Installed", ok: true };
  }
}

export function AddinSettings({ onSection }: { onSection?(section: string): void }) {
  const [status, setStatus] = useState<Partial<Record<AddinApp, AddinStatus>>>({});
  const [busy, setBusy] = useState<AddinApp>();
  const [error, setError] = useState("");
  const load = useCallback(() => {
    for (const { app } of APPS)
      void bridge()
        .officeAction<AddinStatus>("addins.status", { app })
        .then((s) => setStatus((all) => ({ ...all, [app]: s })))
        .catch((e) => setError(String((e as Error)?.message ?? e)));
  }, []);
  useEffect(() => {
    load();
    // The app was quit, started or updated elsewhere: asked again when Key comes forward.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const setup = (app: AddinApp) => {
    setBusy(app);
    setError("");
    void bridge()
      .officeAction<AddinStatus>("addins.setup", { app })
      .then((s) => s?.state && setStatus((all) => ({ ...all, [app]: s })))
      .catch((e) => setError(String((e as Error)?.message ?? e)))
      .finally(() => (setBusy(undefined), load()));
  };
  const uninstall = (app: AddinApp) => {
    setBusy(app);
    setError("");
    void bridge()
      .officeAction<AddinStatus>("addins.uninstall", { app })
      .then((s) => s?.state && setStatus((all) => ({ ...all, [app]: s })))
      .catch((e) => setError(String((e as Error)?.message ?? e)))
      .finally(() => (setBusy(undefined), load()));
  };
  const api = Object.values(status).find((s) => s?.localApi)?.localApi;
  return (
    <>
      {APPS.map(({ app, title, name, footer }) => {
        const said = describe(status[app], name);
        return (
          <Group key={app} title={title} footer={footer}>
            <Row label={`Key Cite for ${name}`} detail={said.text}>
              {said.badge && (
                <span className="kx-settings-badge" data-tone={said.ok ? "ok" : undefined}>
                  {said.badge}
                </span>
              )}
              {said.action && (
                <button className="kx-settings-button" disabled={busy === app} onClick={() => setup(app)}>
                  {said.action}
                </button>
              )}
              {status[app] && status[app]!.state !== "no-app" && status[app]!.state !== "not-installed" && (
                <button className="kx-settings-button" disabled={busy === app} onClick={() => uninstall(app)}>
                  Remove
                </button>
              )}
            </Row>
            <Row label="Connection" detail={said.ok ? `Press Connect in Key Cite's panel in ${name}, then allow it in Key. The add-in can search your library, format citations and fetch review outputs. It cannot change anything in Key.` : "Install the add-in first. Then press Connect in its panel and allow it in Key."} />
          </Group>
        );
      })}
      <Group title="Citations in documents" footer="Key Cite writes citations in Key’s format, one link per cited work, which Key reads and updates. A document can switch to Zotero’s or EndNote’s format in the Citations pane, and its citations are converted.">
        <Row label="Citation style" detail="New documents start with Key’s default style. Each document can use its own.">
          {onSection && (
            <button className="kx-settings-link" onClick={() => onSection("citations")}>
              Citations
              <Icon name="chevronRight" size={10} />
            </button>
          )}
        </Row>
        <Row label="Review tables, figures and text" detail="In a review, choose Insert into Word (Key Cite) or LibreOffice. The output waits in the add-in's panel under From Key." />
      </Group>
      <Group title="Needs" footer={error || undefined}>
        <Row label="Local connections" detail="The add-ins talk to Key on this Mac only. Nothing goes over the internet. Connected add-ins are listed with the other clients.">
          {api && (
            <span className="kx-settings-badge" data-tone={api.enabled ? "ok" : undefined}>
              {api.enabled ? "On" : "Off"}
            </span>
          )}
          {onSection && (
            <button className="kx-settings-link" onClick={() => onSection("local-api")}>
              Local API &amp; command line
              <Icon name="chevronRight" size={10} />
            </button>
          )}
        </Row>
      </Group>
    </>
  );
}
