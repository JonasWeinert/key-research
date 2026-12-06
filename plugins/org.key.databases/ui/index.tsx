// org.key.databases in the renderer (docs/architecture/plugin-packages.md §31): record pages (a
// page, a filtered database, a table database), "All items & linked files", the palette's New
// database, the activity bar's Databases, its help topic and the `org.key.databases.page` seam
// (ui/api.ts) through which other plugins embed a database (the review's records and forms).
// Turned off, all of it leaves at once: a database or page tab shows "Databases is turned off"
// with "Turn on Databases" (contributions/views.tsx), and every table stays on disk, dormant.
//
// The table, property and formula kit the library draws with too (DatabaseView, PropertySheets,
// FormulaBuilder, formula-display, database-client and their models) stays the shell's, beside
// it in the renderer: the library's lists and a source's properties keep working while this is off.
import { contributeActivityItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { RecordPage, RecordsPage } from "./RecordPage";
import { createTableDatabase } from "./database-record-model";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { ContentSpec, RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import type { DatabasePages } from "./api";
import { databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { openSharedTypes, SharedTypesHost } from "./SharedTypeSheets";
import { openTemplates, TemplatesHost } from "./TemplateSheets";
import "./help";

const OWNER = "org.key.databases";
const isSourceRecord = (spec: ContentSpec) => !!spec.record?.properties.sourceType && !(spec.record.kind === "database" && spec.record.properties.table === true);

// A view of a shared type (B3) is a record too: its rows come from every adopting database.
const TypeViewPage = lazyComponent(() => import("./TypeViewPage").then((m) => m.TypeViewPage));
contributeView<ContentSpec>(OWNER, { id: "record", title: "Page", icon: "doc", opens: ["record"], ui: { kind: "native", component: "record" } }, (cx) => cx.spec.record && (cx.spec.record.kind === "view" ? <TypeViewPage workspaceId={cx.workspaceId} record={cx.spec.record} /> : <RecordPage cx={cx} />), {
  accepts: (spec) => !isSourceRecord(spec),
});
contributeView<ContentSpec>(OWNER, { id: "records", title: "All items", icon: "database", opens: [], ui: { kind: "native", component: "records" } }, (cx) => <RecordsPage cx={cx} />);

// The built-in Tasks view (B2): every task-role database's rows, from the task index.
const TasksPage = lazyComponent(() => import("./TasksPage").then((m) => m.TasksPage));
contributeView<ContentSpec>(OWNER, { id: "tasks", title: "Tasks", icon: "todo", opens: [], ui: { kind: "native", component: "tasks" } }, (cx) => <TasksPage workspaceId={cx.workspaceId} />);
contributeMenu<PaletteContext>(OWNER, { action: "database.tasks.list", menu: "palette", title: "Tasks", icon: "todo" }, {
  keywords: "todo to-do due assigned checklist",
  run: async ({ workspaceId }) => {
    if (workspaceId) await shellUi.openContent({ section: "view", view: "tasks", workspaceId });
  },
});

// Shared types (B3): Shared Types… makes and edits them; a database's Shared Type… (its page's
// command, UserDatabasePage) chooses the one it adopts.
contributeHost(OWNER, { id: "shared-types", slot: "app.start", order: 70 }, { render: () => <SharedTypesHost /> });
contributeMenu<PaletteContext>(OWNER, { action: "database.shared-types", menu: "palette", title: "Shared types…", icon: "database", when: "workspace.open" }, {
  keywords: "shared type fields across databases schema",
  run: ({ workspaceId }) => { if (workspaceId) openSharedTypes(workspaceId); },
});
// Templates (B4): Templates… makes and edits them; a database's When a Row Is Added… (its
// page's command) chooses the one each new row makes.
contributeHost(OWNER, { id: "templates", slot: "app.start", order: 71 }, { render: () => <TemplatesHost /> });
contributeMenu<PaletteContext>(OWNER, { action: "database.templates", menu: "palette", title: "Templates…", icon: "database", when: "workspace.open" }, {
  keywords: "template new row rule tasks placeholders",
  run: ({ workspaceId }) => { if (workspaceId) openTemplates({ workspaceId }); },
});
contributeMenu<PaletteContext>(OWNER, { action: "database.typeView.save", menu: "palette", title: "New view of a type", icon: "database" }, {
  keywords: "shared type across databases combined view",
  run: async ({ workspaceId }) => {
    if (!workspaceId) return;
    const types = await databaseCommands(workspaceId).types() as { id: string; name: string }[];
    if (!types.length) { toast("No shared types yet."); return; }
    const record = await databaseCommands(workspaceId).saveTypeView(`All ${types[0].name}`, types[0].id) as RecordItem;
    window.dispatchEvent(new Event("key:records-changed"));
    await shellUi.openContent({ section: "record", workspaceId, record: { ...record, workspaceId } });
  },
});
contributeMenu<PaletteContext>(OWNER, { action: "database.new", menu: "palette", title: "New database", icon: "database" }, {
  keywords: "table grid spreadsheet",
  run: async ({ workspaceId, projectId }) => {
    if (!workspaceId) return;
    const record = await createTableDatabase(workspaceId, projectId);
    window.dispatchEvent(new Event("key:records-changed"));
    await shellUi.openContent({ section: "record", workspaceId, projectId, record });
  },
});

// What databases lend other plugins' UI (contributions/seams.ts): a database's page, to embed
// (a systematic review shows its extraction forms with it).
const UserDatabasePage = lazyComponent(() => import("./UserDatabasePage").then((m) => m.default));
export type { DatabasePages };
provideSeam<DatabasePages>(OWNER, "org.key.databases.page", { UserDatabasePage });

// The activity bar's Databases: every database and page of the workspace.
contributeActivityItem(OWNER, { id: "databases", title: "Databases", icon: "database", order: 400, when: "workspace.open" }, {
  current: (cx) => cx.section === "records" || cx.section === "record",
  run: (cx) => cx.openContent({ section: "records", workspaceId: cx.workspaceId }),
});
