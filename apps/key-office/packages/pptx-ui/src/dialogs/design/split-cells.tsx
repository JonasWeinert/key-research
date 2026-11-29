// Table Layout › Merge › Split Cells on a cell that isn't merged (`splitCells`, the engine's request
// from `table.split` without rows and columns): how many columns and rows to make of it.
import { useState } from "react";
import { NumberInput } from "@key/office-kit/dialogs/fields";
import { Field, Grid, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { num } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf } from "./common";

const SplitCellsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [cols, setCols] = useState<number | null>(num(seed.cols) ?? 2);
  const [rows, setRows] = useState<number | null>(num(seed.rows) ?? 1);
  return (
    <Sheet
      title="Split Cells"
      width={320}
      okDisabled={!cols || !rows || (cols === 1 && rows === 1)}
      onOk={async () => {
        await editor.run("table.split", { rows: rows ?? 1, cols: cols ?? 2, ...(Array.isArray(seed.cell) ? { cell: seed.cell } : {}), ...(typeof seed.id === "number" ? { id: seed.id } : {}) });
        close();
      }}
      close={close}
      name="splitCells"
    >
      <Section>
        <Grid cols={2}>
          <Field label="Number of columns">
            <NumberInput value={cols} onChange={setCols} min={1} max={20} decimals={0} label="Number of columns" />
          </Field>
          <Field label="Number of rows">
            <NumberInput value={rows} onChange={setRows} min={1} max={20} decimals={0} label="Number of rows" />
          </Field>
        </Grid>
      </Section>
    </Sheet>
  );
};

registerDialog("splitCells", SplitCellsDialog);
