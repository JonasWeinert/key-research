// org.key.fill in the renderer: the status bar's item for a running or finished fill, which
// opens that run's review sheet.
import { useState } from "react";
import { contributeStatusItem } from "../contributions/status";
import { useFillStatus } from "../fill-status";
import FillSheet from "../FillSheet";

contributeStatusItem("org.key.fill", { id: "fill", order: 400 }, {
  use: ({ invoke, workspaceId }) => {
    const fill = useFillStatus(invoke, workspaceId);
    const [run, setRun] = useState<string>();
    const sheet = run && workspaceId ? <FillSheet invoke={invoke} workspaceId={workspaceId} targets={[]} runId={run} onClose={() => setRun(undefined)} onSaved={() => {}} /> : undefined;
    // The sheet stays open after the run's item goes.
    return fill.item || sheet ? { item: fill.item, onClick: () => setRun(fill.runId), extra: sheet } : undefined;
  },
});
