// org.key.databases in the renderer: record pages (a page, a filtered database, a table
// database), "All items & linked files", and the New database command.
import { contributeActivityItem } from "../contributions/activity";
import { contributeView } from "../contributions/views";
import { contributeMenu, type PaletteContext } from "../contributions/menus";
import { RecordPage, RecordsPage } from "../RecordPage";
import { createTableDatabase } from "../database-record-model";
import { shellUi } from "../actions-shell";
import type { ContentSpec } from "../WorkspaceContent";
import { provideSeam } from "../contributions/seams";
import { PropertySheet, usePropertyDefinitions } from "../PropertySheets";
import { lazyComponent } from "../lazy";
import { FormulaValue, type DatabasesFormula } from "../formula-display";

const OWNER = "org.key.databases";
const isSourceRecord = (spec: ContentSpec) => !!spec.record?.properties.sourceType && !(spec.record.kind === "database" && spec.record.properties.table === true);

contributeView<ContentSpec>(OWNER, { id: "record", title: "Page", icon: "doc", opens: ["record"], ui: { kind: "native", component: "record" } }, (cx) => cx.spec.record && <RecordPage cx={cx} />, {
  accepts: (spec) => !isSourceRecord(spec),
});
contributeView<ContentSpec>(OWNER, { id: "records", title: "All items", icon: "database", opens: [], ui: { kind: "native", component: "records" } }, (cx) => <RecordsPage cx={cx} />);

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
const UserDatabasePage = lazyComponent(() => import("../UserDatabasePage").then((m) => m.default));
/** `org.key.databases.page`: a database's own page, embedded in another plugin's view. */
export interface DatabasePages {
  UserDatabasePage: typeof UserDatabasePage;
}
provideSeam<DatabasePages>(OWNER, "org.key.databases.page", { UserDatabasePage });
/** `org.key.databases.properties`: the workspace's property definitions and the sheet that adds
 *  or edits one, for pages other plugins draw (a note's page). */
export interface DatabaseProperties {
  usePropertyDefinitions: typeof usePropertyDefinitions;
  PropertySheet: typeof PropertySheet;
}
provideSeam<DatabaseProperties>(OWNER, "org.key.databases.properties", { usePropertyDefinitions, PropertySheet });
// How a formula's value shows, for other plugins' UI (fill's review and cells).
provideSeam<DatabasesFormula>(OWNER, "org.key.databases.formula", { FormulaValue });

// The activity bar's Databases: every database and page of the workspace.
contributeActivityItem(OWNER, { id: "databases", title: "Databases", icon: "database", order: 400, when: "workspace.open" }, {
  current: (cx) => cx.section === "records" || cx.section === "record",
  run: (cx) => cx.openContent({ section: "records", workspaceId: cx.workspaceId }),
});
