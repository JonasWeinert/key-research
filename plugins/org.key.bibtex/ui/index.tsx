// org.key.bibtex in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The Add sheet's JabRef / BibDesk tile and its .bib
// panel (a .bib file dropped on the open panel is the one to link) and the linked files' section
// of Workspace Settings › Zotero. Switched off, both go at once.
import { createElement } from "react";
import { contributeAddManager } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { BibPanel } from "./add-panel";
import { BibLinksSettings } from "./settings";

const OWNER = "org.key.bibtex";

contributeAddManager(OWNER, { id: "bib", order: 30, badge: ".bib", name: "JabRef / BibDesk", detail: "Link your .bib file", title: "Link your .bib file" }, { Panel: BibPanel, takes: (path, open) => open && /\.bib(tex)?$/i.test(path) });

// Last on Workspace Settings › Zotero; shows nothing until a file is linked.
contributeSettingsSection(OWNER, "workspace", "zotero", "bib", 30, ({ invoke, workspaceId }) => (invoke && workspaceId ? createElement(BibLinksSettings, { invoke, workspaceId }) : null));
