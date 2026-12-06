// A plugin's permissions as the person reads them: Settings › Plugins (each plugin's page) and
// the install sheet (PluginInstallSheet.tsx) list them with the reasons the manifest gives.
import type { Permission } from "@key/plugin-api";

/** A permission, as the user reads it. `nameOf` names another plugin by its id. */
export function permissionLabel(p: Permission, nameOf: (id: string) => string = (id) => id): string {
  const some = (list: string[] | undefined, all: string) => (!list?.length || list.includes("*") ? all : list.join(", "));
  switch (p.kind) {
    case "actions": return `Runs Key's actions: ${some(p.patterns, "all of them")}`;
    case "itemsRead": return `Reads items: ${some(p.kinds, "every kind")}`;
    case "itemsWrite": return `Changes items: ${some(p.kinds, "every kind")}`;
    case "filesRead": return `Reads files${p.mediaTypes?.length ? `: ${p.mediaTypes.join(", ")}` : ""}`;
    case "filesWrite": return "Writes files";
    case "annotationsRead": return "Reads highlights and comments";
    case "annotationsWrite": return "Changes highlights and comments";
    case "pluginData": return `${p.write ? "Changes" : "Reads"} ${nameOf(p.plugin)}'s data`;
    case "network": return `Connects to ${some(p.hosts, "any website")}`;
    case "localService": return `Connects to a service on this Mac: port ${p.ports.join(", ")}`;
    case "clipboardRead": return "Reads the clipboard";
    case "clipboardWrite": return "Writes to the clipboard";
    case "openExternalUrl": return "Opens links in your browser";
    case "os": return `Uses macOS: ${p.services.map((s) => ({ dialogs: "open and save dialogs", dragOut: "dragging files out" })[s as string] ?? s).join(", ")}`;
    case "secrets": return "Keeps secrets in the Keychain";
    case "ai": return "Uses your AI provider";
    case "intercept": return `Intercepts ${p.hooks.join(", ")}`;
    case "provide": return `Provides ${p.seams.join(", ")}`;
    case "resident": return "Stays loaded";
    case "background": return "Works in the background";
    case "browserPage": return `Works on web pages: ${some(p.sites, "any site")}`;
  }
}
