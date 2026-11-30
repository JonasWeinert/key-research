import { createRoot } from "react-dom/client";
import { ActionSpecimen, actionSpecimenBuilders, installActionSpecimenHost, type ActionSpecimenSurface } from "./action-specimen-builders";
import { createActionSpecimenHost } from "./action-specimen-model";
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
if (!Object.hasOwn(actionSpecimenBuilders, surface)) throw Error(`Unknown action specimen: ${surface}`);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const host = createActionSpecimenHost();
installActionSpecimenHost(host);
// The capture runner must fail even when production code catches an unexpected host call.
(window as unknown as { actionSpecimenHost: unknown }).actionSpecimenHost = host;
createRoot(document.getElementById("root")!).render(<ActionSpecimen surface={surface as ActionSpecimenSurface} host={host} />);
