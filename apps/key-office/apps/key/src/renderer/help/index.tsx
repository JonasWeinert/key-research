// Key's own Help, contributed by the shell like its other first-party points: the Help tab (a
// view, `{ section: "view", view: "help" }`), the status bar's Help button, and the window's
// cards (What's new at launch, Show me, the tour). Imported once by App.tsx. In-window callers
// use `openHelp(target?)`; the launcher sends the commands `help` and `help:<lesson>`
// (CommandCenter.tsx). Plugins' help topics stay in contributions/help.tsx and show in the tab.
import { contributeView } from "../contributions/views";
import { contributeStatusItem } from "../contributions/status";
import { contributeHost } from "../contributions/hosts";
import { lazyComponent } from "../lazy";
import { HelpOverlays, useHelpStatus } from "./overlays";

export { openHelp, setHelpPlace, showMe } from "./nav";

const HelpView = lazyComponent(() => import("./HelpView").then((m) => m.default));

contributeView("org.key.shell", { id: "help", title: "Help", icon: "help", opens: [], ui: { kind: "native", component: "help" } }, ({ active }) => <HelpView active={active} />, { workspaceless: true });
// At the far end of the bar's own items.
contributeStatusItem("org.key.shell", { id: "help", order: 990 }, { use: useHelpStatus });
contributeHost("org.key.shell", { id: "help-cards", slot: "app.end", order: 91 }, { render: () => <HelpOverlays /> });
