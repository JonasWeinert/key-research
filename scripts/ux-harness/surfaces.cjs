// Every surface the harness measures: how to open it in a tab of its own (so it can be split),
// and which overlays to open in it. A surface returns { viewId } for a shell pane, plus
// `native: ".../pdf.html"` when its content is a native view (the PDF reader, the browser),
// whose page is measured too.
const { wait, until } = require("./lib.cjs");

const open = (target) => async (ctx) => {
  await ctx.action("ui.tab.open", { windowId: ctx.windowId, workspaceId: ctx.ws.id, target });
  return activeView(ctx);
};
async function activeView(ctx) {
  await wait(600);
  const t = await ctx.tabs();
  const tab = t.tabs.find((x) => x.id === t.activeTabId) ?? t.tabs.at(-1);
  return { tabId: tab.id, viewId: tab.views?.[0]?.id ?? tab.activeViewId, kind: tab.views?.[0]?.kind };
}
/** Clicks a control in the pane by accessible name (first match), if present. */
async function press(ctx, viewId, name) {
  const pane = ctx.shell.locator(`[data-content-view="${viewId}"]`);
  const b = pane.getByRole("button", { name, exact: false }).first();
  if (await b.count()) {
    await b.click({ timeout: 3000 }).catch(() => {});
    await wait(500);
    return true;
  }
  return false;
}

/** Library view modes are chosen in the pane's view-mode control. */
const library = (mode) => async (ctx, ids) => {
  const v = await open({ section: "sources" })(ctx, ids);
  await until(() => ctx.shell.locator(`[data-content-view="${v.viewId}"] .kx-row, [data-content-view="${v.viewId}"] .kx-table-row, [data-content-view="${v.viewId}"] [role=row]`).count(), "library rows", 20000).catch(() => {});
  if (mode) await press(ctx, v.viewId, new RegExp(`^${mode}`, "i"));
  return v;
};

const SURFACES = [
  { id: "home", open: async (ctx) => { await ctx.action("ui.home.open", { windowId: ctx.windowId }); return activeView(ctx); } },
  { id: "library-list", open: library("list") },
  { id: "library-table", open: library("table") },
  { id: "library-grid", open: library("grid") },
  { id: "source-page", open: (ctx, ids) => open({ section: "source", sourceId: ids.sources[37] })(ctx) },
  { id: "pdf-reader", native: "/pdf.html", open: async (ctx, ids) => {
      // As the library's Read button does: the reader for the source's file.
      const source = await ctx.call("store_source", { id: ids.pdfs[0] });
      await ctx.shell.evaluate((s) => window.key.openSource({ ...s, documentHash: s.fileHash ?? s.hash, workspaceId: s.workspaceId }), { ...source, workspaceId: ctx.ws.id });
      await until(() => ctx.app.windows().find((p) => p.url().endsWith("/pdf.html") && !p.isClosed()), "the reader", 30000).catch(() => {});
      await wait(2500);
      return activeView(ctx);
    } },
  { id: "web-reader", open: (ctx, ids) => (ids.web ? open({ section: "webpage", sourceId: ids.web })(ctx) : null) },
  { id: "video", open: async (ctx, ids) => {
      if (!ids.video) return null;
      const source = await ctx.call("store_source", { id: ids.video });
      await ctx.shell.evaluate((s) => window.key.openSource({ ...s, documentHash: s.fileHash ?? s.hash, workspaceId: s.workspaceId }), { ...source, workspaceId: ctx.ws.id });
      await wait(2500);
      return activeView(ctx);
    } },
  { id: "note", open: (ctx, ids) => open({ section: "note", noteId: ids.notes[0] })(ctx) },
  { id: "highlights", open: open({ section: "highlights" }) },
  { id: "databases", open: open({ section: "databases" }) },
  ...["table", "board", "calendar", "gallery", "list", "timeline"].map((layout) => ({
    id: `database-${layout}`,
    open: async (ctx, ids) => {
      if (!ids.database) return null;
      const v = await open({ section: "record", recordId: ids.database })(ctx);
      if (layout !== "table") {
        const pane = ctx.shell.locator(`[data-content-view="${v.viewId}"]`);
        const tab = pane.getByRole("tab", { name: new RegExp({ board: "Board", calendar: "Due", gallery: "Gallery", list: "^List", timeline: "Timeline" }[layout], "i") }).first();
        if (await tab.count()) await tab.click({ timeout: 3000 }).catch(() => {});
        else await pane.getByRole("button", { name: new RegExp({ board: "Board", calendar: "Due", gallery: "Gallery", list: "^List", timeline: "Timeline" }[layout], "i") }).first().click({ timeout: 3000 }).catch(() => {});
        await wait(800);
      }
      return v;
    },
  })),
  { id: "canvas", open: (ctx, ids) => (ids.canvas ? open({ section: "canvas", canvasId: ids.canvas })(ctx) : null) },
  { id: "review", open: (ctx, ids) => (ids.review ? open({ section: "review", entityId: ids.review })(ctx) : null) },
  // The review's stages and the full tool panels each keeps (plugins/org.key.review/ui/v2): the
  // tab is opened once, then its stage tab and view are chosen as a person would.
  ...[["Title & abstract", "Queue"], ["Title & abstract", "Reader"], ["Full text", "Reader"], ["Records", "Imports and duplicates"], ["Searches", "Citation searching"], ["Overview", "PRISMA checklist"], ["Overview", "Search report"], ["Overview", "Conduct"], ["Overview", "Setup"], ["Extraction", "Reader and tools"], ["Analysis", "Synthesis tools"], ["Certainty", "Outcomes"], ["Risk of bias", "Assessors and tools"]].map(([stage, view]) => ({
    id: `review-${stage}-${view}`.toLowerCase().replace(/[^a-z]+/g, "-"),
    open: async (ctx, ids) => {
      if (!ids.review) return null;
      const v = await open({ section: "review", entityId: ids.review })(ctx);
      const pane = ctx.shell.locator(`[data-content-view="${v.viewId}"]`);
      await pane.getByRole("tab", { name: new RegExp(`^${stage.replace(/[&]/g, "\\$&")}`) }).first().click({ timeout: 3000 }).catch(() => {});
      await wait(400);
      await pane.getByRole("radio", { name: view, exact: true }).first().click({ timeout: 3000 }).catch(() => {});
      await wait(1200);
      return v;
    },
  })),
  { id: "search", open: async (ctx) => {
      const v = await open({ section: "search" })(ctx);
      const input = ctx.shell.locator(`[data-content-view="${v.viewId}"] input`).first();
      if (await input.count()) { await input.fill("replication"); await input.press("Enter").catch(() => {}); await wait(1500); }
      return v;
    } },
  { id: "inbox", open: open({ section: "inbox" }) },
  { id: "person", open: async (ctx, ids) => {
      const s = await ctx.call("store_source", { id: ids.sources[7] }).catch(() => null);
      const person = s?.creators?.[0];
      return null; // entity ids are resolved by the store; opened from the source page's author link in the overlay pass
    } },
];

module.exports = { SURFACES, activeView, press, open };
