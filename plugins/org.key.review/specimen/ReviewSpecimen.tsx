// The review specimen: the review tab over the fixture, in a frame of a chosen width, for the
// capture script (scripts/review-specimen.cjs). Query: ?stage=<StageId>&sheet=<kind>&theme=dark
// &width=<px>&actor=<personId>&entry=sidebar|send|new|links.
import { createRoot } from "react-dom/client";
import { ReviewTab, type StageId } from "../ui/v2/ReviewTab";
import { ReviewSheetsHost, ReviewsRow, newReview, sendToReview, SendRunToReview } from "../ui/v2/entry";
import { ReviewLinks } from "../ui/review-source-links";
import { saveActor, reviewCalls } from "../ui/v2/model";
import type { SheetRequest } from "../ui/v2/sheets";
import { GlobalDrawerHost } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { createDatabaseSpecimen } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-model";
import { databaseActionRunner } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import { reviewActions, spec } from "./fixture";
// The databases plugin lends its page to the review through its seam (org.key.databases.page),
// as in the app: its renderer half provides it.
import "../../org.key.databases/ui/index";
// The review's explanations (empty states, hints), loaded before its views as the app's plugin
// index does; without them the empty states draw nothing.
import "../ui/help";
import "../../../apps/key-office/apps/key/src/renderer/chrome-tokens.css";
import "../../../apps/key-office/packages/design-system/src/styles.css";
import "../../../apps/key-office/apps/key/src/renderer/design-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/native.css";
import "../../../apps/key-office/apps/key/src/renderer/chrome.css";
import "../../../apps/key-office/apps/key/src/renderer/shell.css";
import "../../../apps/key-office/apps/key/src/renderer/mac-shell.css";
import "../../../apps/key-office/apps/key/src/renderer/menu.css";

const q = new URLSearchParams(location.search);
const invoke = createDatabaseSpecimen(false, false);
const databases = databaseActionRunner(invoke, [], async () => ({}) as never);
const actions = reviewActions((name, p) => databases(name, p));
const shell = async (name: string, params: Record<string, unknown>) => (name === "ui.overlay.open" ? { frames: [] } : name.startsWith("ui.") || name.startsWith("os.") ? null : actions(name, params));
(window as unknown as { key: unknown }).key = { on: () => () => {}, tabAction: async () => null, nativeEditHistory: () => {}, actionWindowId: () => 1, action: shell };
document.documentElement.dataset.theme = q.get("theme") === "dark" ? "dark" : "light";
if (q.get("mode") === "dense") document.documentElement.dataset.kxMode = "dense";
saveActor(spec.id, q.get("actor") ?? "p_ana");
const width = Number(q.get("width")) || 0;
const sheetKind = q.get("sheet");
const sheet: SheetRequest | undefined = !sheetKind
  ? undefined
  : sheetKind === "record"
    ? { kind: "record", rowId: "r19" }
    : sheetKind === "conflicts"
      ? { kind: "conflicts", phase: "tiab" }
      : sheetKind === "outputs"
        ? { kind: "outputs", output: { kind: q.get("output") ?? "prisma" } }
        : ({ kind: sheetKind } as SheetRequest);

function Entry() {
  const which = q.get("entry");
  if (which === "new") setTimeout(() => newReview("specimen"), 300);
  if (which === "send") setTimeout(() => sendToReview("specimen", ["src-1", "src-2", "src-3"]), 300);
  return (
    <div className="key-shell key-ui-root" style={{ display: "flex", height: "100vh" }}>
      <aside className="kx-sidebar" style={{ width: 240, padding: 8 }}>
        <ReviewsRow workspaceId="specimen" currentId={spec.id} />
      </aside>
      <section style={{ padding: 24 }}>
        <ReviewLinks invoke={invoke} workspaceId="specimen" sourceId="src-24" />
        <SendRunToReview workspaceId="specimen" runId="run-1" label="MEDLINE (PubMed)" />
      </section>
      <ReviewSheetsHost />
    </div>
  );
}

function Specimen() {
  if (q.get("entry")) return <Entry />;
  return (
    <main className="key-shell key-ui-root" style={{ height: "100vh", display: "flex" }}>
      <div className="key-content-pane" style={{ width: width || "100%", height: "100%", borderRight: width ? "0.5px solid var(--kx-line-strong)" : undefined, flex: "none" }}>
        <ReviewTab invoke={invoke} workspaceId="specimen" reviewId={spec.id} viewId="view-1" active calls={reviewCalls("specimen")} initialStage={(q.get("stage") as StageId) ?? "overview"} initialView={q.get("view") ?? undefined} initialSheet={sheet} />
      </div>
      {width ? <div style={{ flex: 1, background: "var(--kx-bg-sunken)" }} /> : null}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <>
    <Specimen />
    <GlobalDrawerHost />
  </>,
);
