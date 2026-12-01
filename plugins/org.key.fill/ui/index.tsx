// org.key.fill in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The status bar's item for a running or finished
// fill (it opens that run's review sheet), and the seam the library draws from: the fill sheet
// and the marks of filled cells. Switched off, all of it goes at once and comes back when it is
// switched on.
// Its explanations, in the shell's help registry (the help point).
import "./help";
import { useState } from "react";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { FillUi } from "./api";
import { useFillStatus } from "./fill-status";
import FillSheet from "./FillSheet";
import { FillCellMark, FillCellsProvider, SourceFillCellMark, SourceFillCells } from "./fill-cells";

const OWNER = "org.key.fill";

contributeStatusItem(OWNER, { id: "fill", order: 400 }, {
  use: ({ invoke, workspaceId }) => {
    const fill = useFillStatus(invoke, workspaceId);
    const [run, setRun] = useState<string>();
    const sheet = run && workspaceId ? <FillSheet invoke={invoke} workspaceId={workspaceId} targets={[]} runId={run} onClose={() => setRun(undefined)} onSaved={() => {}} /> : undefined;
    // The sheet stays open after the run's item goes.
    return fill.item || sheet ? { item: fill.item, onClick: () => setRun(fill.runId), extra: sheet } : undefined;
  },
});

provideSeam<FillUi>(OWNER, "org.key.fill.ui", { Sheet: FillSheet, CellsProvider: FillCellsProvider, CellMark: FillCellMark, SourceCells: SourceFillCells, SourceCellMark: SourceFillCellMark });
