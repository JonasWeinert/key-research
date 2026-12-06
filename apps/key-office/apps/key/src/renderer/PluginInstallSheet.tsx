// M2's install sheet (plugins.md §2.8): the person chose a plugin's package folder (Settings ›
// Plugins › Install Plugin…, or the palette's "Install Plugin…"); the kernel checks it and the
// sheet lists what the plugin asks for, each permission with the reason its manifest gives.
// Install copies it into Key turned off (`plugin.install`, crates/key-kernel/src/install.rs);
// Cancel leaves nothing behind. Like the uninstall sheet it hangs from the top of the Settings
// window: Escape and Cancel close only it, Return installs.
import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@key/design-system";
import type { Permission } from "@key/plugin-api";
import { Drawer } from "./motion/Drawer";
import { SheetFooter, SheetHeader } from "./sheet";
import { Waiting } from "./motion";
import { Icon } from "./icons";
import { bridge } from "./library-api";
import { permissionLabel, seamWords } from "./plugin-permissions";
import type { InstallAnswer, SchedulerBridge } from "../shared/scheduler";
import "./plugin-uninstall.css";
import "./plugin-install.css";

const schedulerBridge = () => (bridge() as { scheduler?: SchedulerBridge } | undefined)?.scheduler;

/** The palette's "Install Plugin…" asks Settings › Plugins to start an install. */
export const PLUGIN_INSTALL_REQUEST = "key:plugin-install-request";
let requested = false;
/** Starts an install from anywhere: Settings opens at Plugins, which asks for the folder. */
export function requestPluginInstall() {
  requested = true;
  window.dispatchEvent(new CustomEvent("key:open-settings-section", { detail: { window: "app", section: "plugins" } }));
  window.dispatchEvent(new Event(PLUGIN_INSTALL_REQUEST));
}
/** Whether an install was asked for and not yet started (and forgets it). */
export function takePluginInstallRequest(): boolean {
  const was = requested;
  requested = false;
  return was;
}

/** What a finished install says, in a sentence. */
export function installSummary(answer: InstallAnswer): string {
  return `${answer.name} was installed, turned off. Turn it on in the list when you are ready; its code loads the next time Key starts.`;
}

const clean = (cause: unknown) => String((cause as Error)?.message ?? cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, "").replace(/^invalid_params: /, "");

export function PluginInstallSheet({ path, onClose, onDone, nameOf = (id) => id, api = schedulerBridge() }: {
  /** The package folder the person chose; the sheet is open while it is set. */
  path: string | undefined;
  onClose: () => void;
  onDone: (answer: InstallAnswer) => void;
  nameOf?: (id: string) => string;
  api?: SchedulerBridge;
}) {
  // The folder stays drawn while the sheet animates out.
  const [shown, setShown] = useState(path);
  useEffect(() => { if (path) setShown(path); }, [path]);
  const [preview, setPreview] = useState<InstallAnswer>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The kernel's check of the folder: what the sheet lists.
  useEffect(() => {
    if (!path) return;
    setPreview(undefined);
    setError("");
    setBusy(false);
    if (!api?.install) return setError("Plugins cannot be installed in this view.");
    let live = true;
    api.install(path, true).then(
      (answer) => live && setPreview(answer),
      (cause) => live && setError(clean(cause)),
    );
    return () => void (live = false);
  }, [path, api]);
  const close = () => { if (!busy) onClose(); };
  // Escape closes this sheet, never the Settings window under it.
  useEffect(() => {
    if (!path) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!path || !preview || busy || !api?.install) return;
    setBusy(true);
    setError("");
    api.install(path, false).then(
      (answer) => { setBusy(false); onDone(answer); },
      (cause) => { setBusy(false); setError(clean(cause)); },
    );
  };
  const title = preview ? `Install “${preview.name}”?` : "Install a plugin";
  const uses = [...(preview?.consumes ?? []).map((s) => `Uses ${seamWords(s)}`), ...(preview?.provides ?? []).map((s) => `Offers itself as ${seamWords(s)}`)];
  return createPortal(
    <div className="kx-uninstall-layer">
      <Drawer open={!!path} presentation="sheet" label={title} onClose={close} onExitComplete={() => setShown(undefined)}>
        {shown && (
          <form className="key-property-editor kx-install-sheet" aria-label={title} onSubmit={submit} data-modal-view="install">
            <SheetHeader
              title={title}
              subtitle={preview ? `${preview.publisher} · Version ${preview.version}. It is added turned off.` : shown}
              onClose={close}
              closeDisabled={busy}
            />
            <div className="key-property-body">
              {!preview && !error && (
                <p className="kx-install-checking" role="status">
                  <Waiting size={12} /> Checking the package…
                </p>
              )}
              {preview && (
                <>
                  <p className="kx-install-description">{preview.description}</p>
                  {/* Sideloaded packages carry no signature: who made it is the publisher's word. */}
                  <p className="kx-install-unsigned" role="note">
                    <Icon name="warning" size={12} aria-hidden="true" />
                    <span>Key can't confirm who made this plugin: it isn't signed. “{preview.publisher}” is the name its package gives.</span>
                  </p>
                  <h3 className="kx-install-heading">If you install it and turn it on, it may</h3>
                  {preview.permissions.length ? (
                    <ul className="kx-install-permissions" aria-label="Permissions">
                      {preview.permissions.map((p, i) => (
                        <li key={i}>
                          <strong>{permissionLabel(p.permission as unknown as Permission, nameOf)}</strong>
                          <small>{p.reason}{p.optional ? " Asked when first used." : ""}</small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="kx-install-none">Nothing beyond its own data.</p>
                  )}
                  {uses.length > 0 && <p className="kx-install-seams">{uses.join(" · ")}</p>}
                  <p className="kx-install-trust">Key has not reviewed this plugin. Install it only if you trust where it came from. If its files change after you install it, Key stops loading it until you install it again.</p>
                </>
              )}
              {error && <p className="kx-uninstall-error" role="alert">{error}</p>}
            </div>
            <SheetFooter>
              <Button type="button" onClick={close} disabled={busy}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={!preview || busy} data-autofocus>{busy ? "Installing…" : "Install"}</Button>
            </SheetFooter>
          </form>
        )}
      </Drawer>
    </div>,
    document.body,
  );
}
