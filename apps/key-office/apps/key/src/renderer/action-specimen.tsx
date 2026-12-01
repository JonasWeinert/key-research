import { createRoot } from "react-dom/client";
import { ActionSpecimen, actionSpecimenBuilders, installActionSpecimenHost, type ActionSpecimenSurface } from "./action-specimen-builders";
import { createActionSpecimenHost, createShellSpecimenHost } from "./action-specimen-model";
import { shellSpecimens } from "./shell-specimen";
import "./chrome-tokens.css";
import "@key/design-system/styles.css";
import "./design-shell.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
import "./menu.css";
import "./action-specimen.css";

const query = new URLSearchParams(location.search), surface = query.get("surface") ?? "library-list";
const shell = Object.hasOwn(shellSpecimens, surface) ? shellSpecimens[surface as keyof typeof shellSpecimens] : undefined;
if (!shell && !Object.hasOwn(actionSpecimenBuilders, surface)) throw Error(`Unknown action specimen: ${surface}`);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const host = shell ? createShellSpecimenHost(shell.section, shell.content, "settings" in shell ? shell.settings : undefined, "counts" in shell ? shell.counts : undefined) : createActionSpecimenHost();
installActionSpecimenHost(host);
// The capture runner must fail even when production code catches an unexpected host call.
(window as unknown as { actionSpecimenHost: unknown }).actionSpecimenHost = host;
createRoot(document.getElementById("root")!).render(shell ? shell.render() : <ActionSpecimen surface={surface as ActionSpecimenSurface} host={host} />);
