// What org.key.fill offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType, ReactNode } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { CellMark } from "./fill-cells";

export type { Estimate, Item, Passage, Recipe, RunSummary } from "./FillSheet";
export type { Cell, CellMark, Marks } from "./fill-cells";

/** The fill sheet: pick or write a recipe, test it, run it, review what it proposes. */
export interface FillSheetProps {
  invoke: Invoke;
  workspaceId: string;
  /** The selected sources (ids or content hashes). */
  targets: string[];
  propertyName?: string;
  /** Open straight into the review of this run. */
  runId?: string;
  onClose: () => void;
  onSaved: () => void;
}

/** `org.key.fill.ui`: the fill sheet and the marks filled cells carry where values show. */
export interface FillUi {
  Sheet: ComponentType<FillSheetProps>;
  /** The workspace's cell marks for the marks below it (the library, a source's page). */
  CellsProvider: ComponentType<{ invoke: Invoke; workspaceId: string; version?: unknown; children: ReactNode }>;
  /** A cell's "edited" or "out of date" mark, which opens its popover. */
  CellMark: ComponentType<{ sourceId: string; property: string; mark?: CellMark }>;
  /** One source's marks, for the `SourceCellMark`s below it (its details). */
  SourceCells: ComponentType<{ sourceId: string; children: ReactNode }>;
  SourceCellMark: ComponentType<{ sourceId: string; property: string }>;
}
