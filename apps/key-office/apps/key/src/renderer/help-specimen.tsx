// Help topic sheets (contributions/help.tsx), as the Help menu and the palette open them.
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import { GlobalDrawerHost } from "./GlobalDrawer";
import { HelpTopicHost, openHelpTopic } from "./contributions/help";
import "../../../../../../plugins/org.key.review/ui/help-review";
import "../../../../../../plugins/org.key.feeds/ui/help";
import "@key/design-system/styles.css";
import "./chrome-tokens.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const noop = () => {};
Object.assign(window, { key: { automation: true, on: () => noop, actionWindowId: () => 1, tabAction: async () => ({ frames: [] }), action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : {}) } });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
const [owner, id] = (query.get("topic") ?? "org.key.review/systematic-reviews").split("/");
function Open() {
  useEffect(() => { setTimeout(() => openHelpTopic(owner, id), 50); }, []);
  return null;
}
createRoot(document.getElementById("root")!).render(<main className="key-shell key-ui-root" style={{ height: "100vh" }}>
  <HelpTopicHost /><GlobalDrawerHost /><Open />
</main>);
