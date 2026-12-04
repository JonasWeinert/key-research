// The review smokes' calls: review v2's typed actions (plugins/org.key.review/manifest.json),
// decided by the kernel as the review's panels call them (ui/review-actions.ts), never raw host
// commands. The smokes may write v1's parameter names; they are renamed as the panels' are
// (`recordId` → `rowId`, `recordIds` → `rowIds`, `actor`/`viewer` → `person`, `stage` ta/ft →
// `phase` tiab/ft).
function v2Params(params) {
  const out = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined) continue;
    if (v === null && k === "query") {
      out.query = {};
      continue;
    }
    if (k === "recordId") out.rowId = v;
    else if (k === "recordIds") out.rowIds = v;
    else if (k === "actor" || k === "viewer") out.person ??= v;
    else if (k === "stage" && (v === "ta" || v === "ft" || v === "tiab")) out.phase = v === "ft" ? "ft" : "tiab";
    else out[k] = v;
  }
  return out;
}

/** `act(name, params)` in this window (a Playwright page) for the workspace `workspaceId`. */
function reviewActions(page, workspaceId) {
  return (name, params = {}) => {
    if (!/^review\./.test(name)) throw Error(`Not a review action: ${name}`);
    const p = v2Params(params);
    // v1 named a new review `name` and answered `{reviewId, actor}`; v2 takes `title` and
    // answers the review itself (its lead is the first member).
    if (name === "review.create" && p.title === undefined && p.name !== undefined) {
      p.title = p.name;
      delete p.name;
    }
    // v1 screened each record once unless the protocol asked for more; v2 starts at two.
    if (name === "review.create" && p.protocol === undefined) p.protocol = { reviewersPerRecord: 1 };
    const answer = page.evaluate(({ name, params }) => window.key.action(name, params), { name, params: { workspaceId, ...p } });
    return name === "review.create" ? answer.then((r) => ({ ...r, reviewId: r.id, actor: r.team?.[0]?.id })) : answer;
  };
}

/** v1's "import records as a batch" on v2: `review.records.add` with the batch as its search
 *  (citation searching, websites and registers keep their kind for PRISMA's columns). */
function importRecords(act, { reviewId, records, batch = {} }) {
  const name = batch.name ?? "";
  const kind = /citation/i.test(name) || batch.kind === "citations" ? "citations" : batch.group === "databases" ? "database" : batch.group === "registers" ? "register" : batch.group === "websites" ? "website" : "other";
  // v2's record names the journal `venue` and the abstract `abstract`.
  const rows = records.map(({ abstractText, journal, ...r }) => ({ ...r, ...(abstractText === undefined ? {} : { abstract: abstractText }), ...(journal === undefined ? {} : { venue: journal }) }));
  return act("review.records.add", { reviewId, records: rows, label: name, kind, ...(batch.strategy ? { query: batch.strategy } : {}) });
}

/** v1's screening rule for a review made in the sheet: one reviewer per record at both stages
 *  (v2 starts at two). */
async function oneScreener(act, reviewId) {
  const s = await act("review.summary", { reviewId, viewer: "" });
  const rules = s.protocol.rules;
  const protocol = { ...s.protocol, rules: { ...rules, ta: { ...rules.ta, reviewers: 1 }, ft: { ...rules.ft, reviewers: 1 } } };
  await act("review.protocol.save", { reviewId, protocol, note: "", actor: s.team[0].id, rescreen: false });
}

/** v1's team save on v2: `review.update {team}` (an owner leads; everyone else reviews). */
function saveTeam(act, { reviewId, members }) {
  return act("review.update", { reviewId, team: members.map((m) => ({ role: (m.roles ?? []).includes("owner") ? "lead" : "reviewer", ...m })) });
}

/** Opens v2's "New systematic review" sheet as the palette's "New systematic review…" does
 *  (plugins/org.key.review/ui/v2/entry.tsx `newReview`; the sidebar's Reviews row shows only
 *  once there is a review). */
async function openNewReviewSheet(app, page, workspaceId) {
  await page.evaluate((workspaceId) => window.dispatchEvent(new CustomEvent("key:review-sheet", { detail: { kind: "new", workspaceId } })), workspaceId);
  const sheet = page.getByRole("dialog", { name: "New systematic review" });
  await sheet.waitFor();
  return sheet;
}

/** A review tab's stage (its tab in "Review stages") and one of its views (the "View" control):
 *  v1's tabs are v2's stages, and v1's full panels are each stage's second view. */
async function goTo(page, stage, view) {
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page.getByRole("tablist", { name: "Review stages" }).getByRole("tab", { name: new RegExp(`^${esc(stage)}`) }).click();
  if (view) await page.getByRole("radiogroup", { name: "View", exact: true }).getByRole("radio", { name: view, exact: true }).click();
}

module.exports = { reviewActions, v2Params, importRecords, saveTeam, openNewReviewSheet, goTo, oneScreener };
