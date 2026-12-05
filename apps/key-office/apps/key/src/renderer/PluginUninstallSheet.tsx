// K4's uninstall sheet (plugins.md §2.8, §10): an installed plugin leaves Key, and the person
// says what happens to its data in every workspace: keep it dormant, export it then delete it,
// or delete it. The kernel decides and does the uninstall (`plugin.uninstall`, crates/key-kernel);
// main runs the data step in each workspace. Opened from a plugin's page in Settings › Plugins and
// from the activity monitor. It hangs from the top of the Settings window like a macOS sheet on
// a sheet: Escape and Cancel close only it, Return uninstalls.
import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@key/design-system";
import { Drawer } from "./motion/Drawer";
import { SheetFooter, SheetHeader } from "./sheet";
import { bridge } from "./library-api";
import type { SchedulerBridge, UninstallData, UninstallResult } from "../shared/scheduler";
import "./plugin-uninstall.css";

const CHOICES: { id: UninstallData; label: string; detail: string }[] = [
  { id: "keep", label: "Keep its data", detail: "It stays in each workspace, unused, and comes back if you install the plugin again." },
  { id: "exportThenDelete", label: "Export, then delete", detail: "Each workspace's data is saved as a JSON file in its Plugin data folder, then deleted. You can undo the deletion in History." },
  { id: "delete", label: "Delete its data", detail: "It is removed from each workspace. You can undo this in History until the history is compacted." },
];

/** Tells Settings › Plugins an uninstall finished, so it goes back to the list and says so
 *  (`detail`: the plugin id and a sentence). */
export const PLUGIN_UNINSTALLED = "key:plugin-uninstalled";

const schedulerBridge = () => (bridge() as { scheduler?: SchedulerBridge } | undefined)?.scheduler;

/** What a finished uninstall says, in a sentence. */
export function uninstallSummary(result: UninstallResult, nameOf: (id: string) => string = (id) => id): string {
  const failed = result.workspaces?.filter((w) => !w.ok) ?? [];
  const also = result.turnedOff.length ? ` ${result.turnedOff.map(nameOf).join(", ")} ${result.turnedOff.length > 1 ? "were" : "was"} turned off: ${result.turnedOff.length > 1 ? "they need" : "it needs"} it.` : "";
  const data = failed.length ? ` Its data could not be changed in ${failed.length === 1 ? "one workspace" : `${failed.length} workspaces`}: ${failed[0].error ?? "unknown error"}.` : "";
  return `${result.name} was uninstalled.${also}${data}`;
}

export function PluginUninstallSheet({ plugin, open, onClose, onDone, api = schedulerBridge() }: {
  plugin: { id: string; name: string } | undefined;
  open: boolean;
  onClose: () => void;
  onDone: (result: UninstallResult) => void;
  api?: SchedulerBridge;
}) {
  // The plugin stays drawn while the sheet animates out.
  const [shown, setShown] = useState(plugin);
  useEffect(() => { if (plugin) setShown(plugin); }, [plugin]);
  const [choice, setChoice] = useState<UninstallData>("keep");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) { setChoice("keep"); setError(""); setBusy(false); } }, [open, plugin?.id]);
  const close = () => { if (!busy) onClose(); };
  // Escape closes this sheet, never the Settings window under it.
  useEffect(() => {
    if (!open) return;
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
    if (!shown || busy) return;
    if (!api?.uninstall) return setError("Plugins cannot be uninstalled in this view.");
    setBusy(true);
    setError("");
    api.uninstall(shown.id, choice).then(
      (result) => { setBusy(false); onDone(result); },
      (cause) => { setBusy(false); setError(String(cause?.message ?? cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); },
    );
  };
  const title = shown ? `Uninstall “${shown.name}”?` : "Uninstall";
  return createPortal(
    <div className="kx-uninstall-layer">
      <Drawer open={open && !!shown} presentation="sheet" label={title} onClose={close} onExitComplete={() => setShown(undefined)}>
        {shown && (
          <form className="key-property-editor kx-uninstall-sheet" aria-label={title} onSubmit={submit} data-modal-view="uninstall">
            <SheetHeader title={title} subtitle="It leaves Key in every workspace. Its settings, grants and secrets go with it." onClose={close} closeDisabled={busy} />
            <div className="key-property-body">
              <fieldset className="kx-uninstall-choices" disabled={busy}>
                <legend>Its data</legend>
                {CHOICES.map((c) => (
                  <label key={c.id} data-checked={choice === c.id || undefined}>
                    <input type="radio" name="uninstall-data" value={c.id} checked={choice === c.id} onChange={() => setChoice(c.id)} data-autofocus={choice === c.id || undefined} />
                    <span>
                      <strong>{c.label}</strong>
                      <small>{c.detail}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {error && <p className="kx-uninstall-error" role="alert">{error}</p>}
            </div>
            <SheetFooter>
              <Button type="button" onClick={close} disabled={busy}>Cancel</Button>
              <Button type="submit" variant={choice === "keep" ? "primary" : "danger"} disabled={busy}>{busy ? "Uninstalling…" : "Uninstall"}</Button>
            </SheetFooter>
          </form>
        )}
      </Drawer>
    </div>,
    document.body,
  );
}
