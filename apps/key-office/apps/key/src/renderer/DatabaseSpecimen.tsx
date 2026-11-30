import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Input } from "@key/design-system";
import { ItemPage } from "./ItemPage";
import UserDatabasePage from "./UserDatabasePage";
import { createDatabaseSpecimen } from "./database-specimen-model";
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
// Shell chrome only (overlays, titles): no native views or library actions in this specimen.
const shellChrome = async (name: string) => { if (name === "ui.overlay.open") return { frames: [] }; if (name.startsWith("ui.")) return null; throw TypeError(`No ${name} action in the database specimen`); };
(window as unknown as { key: unknown }).key = { on, tabAction: async () => null, action: shellChrome, actionWindowId: () => 1, nativeEditHistory: () => {} };
function Specimen() {
  const [title, setTitle] = useState(record.title);
  const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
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
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Specimen />);
