// The shell's Uninstall section at the end of each installed plugin's page in Settings › Plugins
// (the `plugin` slot, PluginsSettings.tsx): it opens K4's uninstall sheet. Key's own plugins are
// switched off, never uninstalled, so their pages have no such section.
import { useState } from "react";
import { contributeSettingsPage } from "../settings-catalog";
import { Group, Row } from "../Settings";
import { PLUGIN_UNINSTALLED, PluginUninstallSheet, uninstallSummary } from "../PluginUninstallSheet";
import { installedPlugins, kernelPlugins } from "../contributions/lifecycle";
import { pluginManifests } from "../contributions/plugin-manifests";

const nameOf = (id: string) => pluginManifests.find((m) => m.id === id)?.name ?? installedPlugins().find((m) => m.id === id)?.name ?? id;

export function PluginUninstallSection({ pluginId }: { pluginId: string }) {
  const [open, setOpen] = useState(false);
  const plugin = installedPlugins().find((m) => m.id === pluginId) ?? pluginManifests.find((m) => m.id === pluginId && m.layer === "user");
  if (!plugin) return null;
  return (
    <>
      <Group title="Uninstall" footer="Its package folder stays on this Mac.">
        <Row label={`Uninstall ${plugin.name}`} detail="Removes it from Key. You choose what happens to its data.">
          <button type="button" className="kx-settings-button" onClick={() => setOpen(true)}>Uninstall…</button>
        </Row>
      </Group>
      <PluginUninstallSheet
        plugin={{ id: plugin.id, name: plugin.name }}
        open={open}
        onClose={() => setOpen(false)}
        onDone={(result) => {
          setOpen(false);
          void kernelPlugins.list().catch(() => undefined);
          window.dispatchEvent(new CustomEvent(PLUGIN_UNINSTALLED, { detail: { id: result.plugin, text: uninstallSummary(result, nameOf) } }));
        }}
      />
    </>
  );
}

contributeSettingsPage("org.key.shell", "plugin", 0, { id: "plugin-uninstall", label: "Uninstall", icon: "uninstall", keywords: "uninstall remove plugin data keep export delete" }, (cx) => (cx.pluginId ? <PluginUninstallSection pluginId={cx.pluginId} /> : null));
