// The review's data in the shell specimens (`shell-review`, `shell-review-screening`): the action
// specimen finds this file by glob, as the shell finds the package's ui/, and answers the review
// tab's typed calls from the review specimen's fixture.
import { createDatabaseSpecimen } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-model";
import { databaseActionRunner } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import { saveActor } from "../ui/v2/model";
import { reviewActions, spec } from "./fixture";

export const shellSpecimen = {
  section: "review",
  /** The tab's content: the fixture's review. */
  content: { entityId: spec.id, title: spec.title },
  /** Answers `review.*` and the review's own `database.*` calls; undefined for anything else. */
  actions() {
    saveActor(spec.id, "p_ana");
    const invoke = createDatabaseSpecimen(false, false);
    const databases = databaseActionRunner(invoke, [], async () => ({}) as never);
    const run = reviewActions((name, p) => databases(name, p));
    return (name: string, params: Record<string, unknown>) =>
      name.startsWith("review.") || name.startsWith("database.") || name === "library.item.view" ? run(name, params) : undefined;
  },
};
