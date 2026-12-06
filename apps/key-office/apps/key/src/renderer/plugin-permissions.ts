// A plugin's permissions as the person reads them: Settings › Plugins (each plugin's page) and
// the install sheet (PluginInstallSheet.tsx) list them with the reasons the manifest gives.
import type { Permission } from "@key/plugin-api";

/** Seams as the person reads them; an unknown one by its id. */
const SEAM_WORDS: Record<string, string> = {
  "media.transcriber": "a transcriber for video and audio",
  "ocr.engine": "text recognition for scanned PDFs",
  "pdf.renderer": "a PDF renderer",
  "cite.processor": "a citation formatter",
  "search.embeddings": "search by meaning",
  "files.importers": "a file importer",
  "files.exporters": "a file exporter",
  "metadata.resolvers": "a source of reference details",
  "ai.models": "an AI model",
};
export const seamWords = (seam: string) => SEAM_WORDS[seam] ?? seam;

/** Hooks as the person reads them. */
const hookWords = (hook: string) => (hook === "action.run" ? "every action before it runs" : hook);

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
    case "intercept": return `Sees and can change or stop ${p.hooks.map(hookWords).join(", ")}`;
    case "provide": return `Offers itself as ${p.seams.map(seamWords).join(", ")}, for you to pick in Settings › Plugins`;
    case "resident": return "Stays loaded while Key runs";
    case "background": return "Works in the background";
    case "browserPage": return `Works on web pages: ${some(p.sites, "any site")}`;
    // A kind this version of Key does not know yet: named as the manifest gives it.
    default: return `Asks for ${(p as { kind: string }).kind}`;
  }
}
