/** The classic review panels' calls (citation searching, duplicates, the reader with marks and
 *  the in-pane browser, extraction tools, advanced synthesis, conduct, the reporting pages) on
 *  review v2. The engine ported each v1 command as a v2 action (crates/key-review/src/port/
 *  actions.json: the v2 action and the command it runs); this file sends the panels' calls to
 *  those actions with v2's parameter names (`rowId`, `rowIds`, `person`, `phase` with `tiab`/
 *  `ft`). The answers keep their shapes, so the panels draw what they drew. No data logic. */
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import ported from "../crates/key-review/src/port/actions.json";

export type ReviewAction = `library.review.${string}`;

/** The panel's command name → the v2 action. Main's AI steps and a full text's bytes are
 *  actions of main's half (main/plugin.ts). */
const ACTIONS: Record<string, string> = {
  ...Object.fromEntries((ported as string[][]).map(([action, command]) => [command, action])),
  aiSuggest: "review.ai.suggest",
  aiExtract: "review.ai.extract",
  fulltextBytes: "review.fulltext.bytes",
  create: "review.create",
  delete: "review.delete",
};

/** v2's names for the panels' parameters. */
export function v2Params(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    // A null filter means "no filter": an empty one says the same to every engine version.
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

/** The v2 action a panel's command runs (`library.review.chaseView` → `review.chase.view`). */
export const v2Action = (action: ReviewAction) => ACTIONS[action.slice("library.review.".length)] ?? action;

export function reviewAction<T = unknown>(workspaceId: string, action: ReviewAction, params: Record<string, unknown> = {}): Promise<T> {
  return bridge().action<T>(v2Action(action), { workspaceId, ...v2Params(params) });
}
