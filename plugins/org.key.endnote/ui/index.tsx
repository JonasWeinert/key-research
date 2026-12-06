// org.key.endnote in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The Add sheet's EndNote tile and panel (a dropped
// .enl library opens it) and the followed library's section of Settings › This workspace › Reference managers.
// Switched off, both go at once.
import { createElement } from "react";
import { contributeAddManager } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { EndNotePanel } from "./add-panel";
import { EndNoteSettings } from "./settings";

const OWNER = "org.key.endnote";
const LIBRARY = /\.(enl|enlp)\/?$/i;

contributeAddManager(OWNER, { id: "endnote", order: 20, badge: "EN", name: "EndNote", detail: "Import, or keep following", title: "Import or keep following an EndNote library" }, { Panel: EndNotePanel, takes: (path) => LIBRARY.test(path) });

// After Zotero's rows; shows nothing until a library is followed.
contributeSettingsSection(OWNER, "workspace", "zotero", "endnote", 20, ({ invoke, workspaceId }) => (invoke && workspaceId ? createElement(EndNoteSettings, { invoke, workspaceId }) : null));
