// View › Show › Grid and Guides (`gridOptions`): snap to the grid and its spacing, smart guides
// (the host's `view.prefs`), the gridlines (the editor's `view.gridlines`) and the drawing guides
// (`guide.add {defaults}` / `guide.delete`) (egui `grid_options`).
import { useState } from "react";
import { Check, MeasureInput } from "@key/office-kit/dialogs/fields";
import { Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { runSteps } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog, type PptxController } from "../../state/controller";

export interface GridPrefs {
  snapToGrid: boolean;
  gridSpacing: number;
  smartGuides: boolean;
  gridlines: boolean;
  guides: boolean;
}

/** The host's snapping prefs to change, or null when they're as they were. */
export function prefsParams(start: GridPrefs, now: GridPrefs): Record<string, unknown> | null {
  const p: Record<string, unknown> = {};
  if (now.snapToGrid !== start.snapToGrid) p.snapToGrid = now.snapToGrid;
  if (Math.abs(now.gridSpacing - start.gridSpacing) > 1e-6) p.gridSpacing = Math.min(288, Math.max(1, now.gridSpacing));
  if (now.smartGuides !== start.smartGuides) p.smartGuides = now.smartGuides;
  return Object.keys(p).length ? p : null;
}

const GridOptionsDialog: DialogComponent = ({ editor, close }) => {
  const d = editor as PptxController;
  const dv = d.deck?.deckView;
  const guideCount = Array.isArray(dv?.guides) ? dv.guides.length : 0;
  const [start] = useState<GridPrefs>(() => ({
    snapToGrid: dv?.snapToGrid ?? true,
    gridSpacing: dv?.gridSpacing ?? 7.2,
    smartGuides: dv?.smartGuides ?? true,
    gridlines: editor.state.view.gridlines,
    guides: guideCount > 0,
  }));
  const [s, setS] = useState(start);
  const set = (p: Partial<GridPrefs>) => setS({ ...s, ...p });
  return (
    <Sheet
      title="Grid and Guides"
      width={420}
      onOk={async () => {
        const prefs = prefsParams(start, s);
        if (prefs) await editor.run("view.prefs", prefs);
        if (s.gridlines !== start.gridlines) await editor.run("view.gridlines", { value: s.gridlines });
        if (s.guides !== start.guides) {
          if (s.guides) await editor.run("guide.add", { defaults: true });
          else await runSteps(editor, Array.from({ length: guideCount }, (_, i) => ["guide.delete", { index: guideCount - 1 - i }] as [string, unknown]));
        }
        close();
      }}
      close={close}
      name="gridOptions"
    >
      <Section title="Snap to">
        <Check checked={s.snapToGrid} onChange={(v) => set({ snapToGrid: v })} label="Snap objects to grid" />
      </Section>
      <Section title="Grid settings">
        <Row label="Spacing">
          <MeasureInput value={s.gridSpacing} min={1} max={288} label="Grid spacing" onChange={(v) => v !== null && set({ gridSpacing: v })} />
        </Row>
        <Check checked={s.gridlines} onChange={(v) => set({ gridlines: v })} label="Display grid on screen" />
      </Section>
      <Section title="Guide settings">
        <Check checked={s.guides} onChange={(v) => set({ guides: v })} label="Display drawing guides on screen" hint={start.guides && !s.guides ? "Turning guides off removes them from the presentation." : undefined} />
        <Check checked={s.smartGuides} onChange={(v) => set({ smartGuides: v })} label="Display smart guides when shapes are aligned" />
      </Section>
    </Sheet>
  );
};

registerDialog("gridOptions", GridOptionsDialog);
