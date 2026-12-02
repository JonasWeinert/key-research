import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Input } from "@key/design-system";
import { ItemPage } from "./item-page-frame";
import UserDatabasePage from "../../../../../../plugins/org.key.databases/ui/UserDatabasePage";
import { GlobalDrawerHost } from "./GlobalDrawer";
import { PluginOffView } from "./contributions/views";
import { createDatabaseSpecimen } from "./database-specimen-model";
import { databaseActionRunner } from "./database-specimen-actions";
import "./chrome-tokens.css";
import "@key/design-system/styles.css";
import "./design-shell.css";
import "./native.css";
import "./chrome.css";
import "./shell.css";
import "./mac-shell.css";
import "./menu.css";

const invoke = createDatabaseSpecimen(false, new URLSearchParams(location.search).has("paging"));
const on = () => () => {};
const record = {
  id: "specimen",
  kind: "database",
  title: "Research projects",
  body: "",
  revision: 1,
  properties: { table: true },
};
// The in-memory host serves the typed database actions the page calls; shell chrome
// (overlays, titles) draws no native views here. Non-database actions the controls use:
// search everywhere and the library list's count for a filtered bulk add.
const fallback = async <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
  // Search everywhere: the specimen library answers its existing command.
  if (name === "library.find") { const { workspaceId, ...args } = params; return invoke<T>("store_find", args, String(workspaceId)); }
  if (name === "library.source.list") return { items: [], total: (params.filters as unknown[] | undefined)?.length ? 2 : 4, counts: {}, groups: [] } as T;
  throw Error(`No specimen route for ${name}`);
};
const databaseActions = databaseActionRunner(invoke, [], fallback);
const shellChrome = async (name: string, params: Record<string, unknown>) => name === "ui.overlay.open" ? { frames: [] } : name.startsWith("ui.") ? null : databaseActions(name, params);
(window as unknown as { key: unknown }).key = { on, tabAction: async (name: string) => (name === "global-overlay-open" ? { frames: [] } : null), nativeEditHistory: () => {}, actionWindowId: () => 1, action: shellChrome };
function Specimen() {
  const [title, setTitle] = useState(record.title);
  const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  // `?off`: the database's tab while Databases is turned off (contributions/views.tsx).
  if (new URLSearchParams(location.search).has("off"))
    return (
      <main className="key-shell key-ui-root" style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
        <PluginOffView pluginId="org.key.databases" icon="database" />
      </main>
    );
  return (
    <main className="key-shell key-ui-root" style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <ItemPage
        kind="record"
        className="key-record-editor key-record-page key-database-record-page"
        innerClassName="key-record-page-inner"
        appearance={{}}
        onAppearance={() => {}}
        defaultIcon="database"
        bar={
          <div className="key-record-top">
            <span>Workspace / Pages / database</span>
          </div>
        }
        title={
          <Input
            className="key-record-title"
            aria-label="Page title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        }
      >
        <UserDatabasePage record={record} workspaceId="specimen" invoke={invoke} on={on} visible focused />
      </ItemPage>
      <GlobalDrawerHost />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Specimen />);
