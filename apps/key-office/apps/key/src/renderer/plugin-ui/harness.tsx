// The plugin runtime's end-to-end page (scripts/plugin-runtime/): the shell's inspector frame
// and item context menu with sandboxed plugins' contributions, in a real Electron window with
// the app's preload, against main's real pool, router and sandbox. `?theme=dark` for dark.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@key/design-system/styles.css";
import "../chrome-tokens.css";
import "../design-shell.css";
import "../native.css";
import "../chrome.css";
import "../shell.css";
import "../mac-shell.css";
import "../menu.css";
import "../inspector.css";
import { List, ListRow } from "@key/design-system";
import { Icon } from "../icons";
import { InspectorSections, type InspectorContext } from "../contributions/inspector";
import { ItemHeader, ItemLayer, showMenu } from "../item-ui";
import { itemMenuEntries } from "../item-menu";
import { onToast, setShellContext, type ItemInfo } from "../item-actions";
import type { Invoke } from "../library-api";
import { registerSandboxedPlugins } from "./register";

const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "dark" ? "dark" : "light";
const workspaceId = "harness";
const sourceId = query.get("source") ?? "src-long";
const invoke = (() => Promise.reject(new Error("The harness has no library"))) as unknown as Invoke;
setShellContext({ invoke, workspaceId });

const item = { kind: "source" as const, id: sourceId, title: query.get("title") ?? "Attention and effort in reading long texts" };
const info = { item, title: item.title, kindLabel: "Article", icon: "doc", subtitle: "Kahneman, Tversky · 2019", exists: true, source: { id: sourceId } } as unknown as ItemInfo;
const cx: InspectorContext = { invoke, workspaceId, item, items: [item], info };

function Harness() {
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<string[]>([]);
  useEffect(() => {
    void registerSandboxedPlugins().then(() => setReady(true));
    return onToast((toast) => setToasts((list) => [...list, toast.message]));
  }, []);
  return (
    <div className="kx-harness" data-ready={ready || undefined}>
      <List className="key-ui-root" style={{ position: "fixed", left: 0, top: 48, width: 420 }}>
        <ListRow
          as="button"
          className="kx-harness-target"
          selected
          leading={<Icon name="doc" size={14} />}
          detail={info.subtitle}
          onContextMenu={(e) => { e.preventDefault(); showMenu({ x: e.clientX, y: e.clientY, entries: itemMenuEntries([{ item, title: item.title }]) }); }}
        >
          {item.title}
        </ListRow>
      </List>
      <aside className="kx-inspector-panel key-ui-root" aria-label="Inspector" style={{ top: 0 }}>
        <div className="kx-inspector-panel-bar"><span>Inspector</span></div>
        <div className="kx-inspector-panel-scroll">
          <div className="kx-inspector-card"><ItemHeader info={info} /></div>
          {ready && <InspectorSections cx={cx} />}
        </div>
      </aside>
      <ItemLayer />
      <ol className="kx-harness-toasts" aria-label="Toasts" style={{ position: "fixed", left: 16, bottom: 16, margin: 0, padding: 0, listStyle: "none" }}>
        {toasts.map((t, i) => <li key={i}>{t}</li>)}
      </ol>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
