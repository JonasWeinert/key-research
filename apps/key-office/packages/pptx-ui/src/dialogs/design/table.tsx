// Insert › Table › Insert Table… (`table`, also `insert.table` without rows and columns; egui
// `dlg_table`). The menu's grid is `table-grid.tsx`.
import { useState } from "react";
import { NumberInput } from "@key/office-kit/dialogs/fields";
import { Field, Grid, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { num } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { seedOf } from "./common";

const InsertTableDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [cols, setCols] = useState<number | null>(num(seed.cols) ?? 5);
  const [rows, setRows] = useState<number | null>(num(seed.rows) ?? 2);
  return (
    <Sheet
      title="Insert Table"
      width={320}
      okLabel="Insert"
      okDisabled={!cols || !rows}
      onOk={async () => {
        await editor.run("insert.table", { rows: rows ?? 2, cols: cols ?? 5, ...(seed.rect ? { rect: seed.rect } : {}) });
        close();
      }}
      close={close}
      name="insertTable"
    >
      <Section>
        <Grid cols={2}>
          <Field label="Number of columns">
            <NumberInput value={cols} onChange={setCols} min={1} max={75} decimals={0} label="Number of columns" />
          </Field>
          <Field label="Number of rows">
            <NumberInput value={rows} onChange={setRows} min={1} max={75} decimals={0} label="Number of rows" />
          </Field>
        </Grid>
      </Section>
    </Sheet>
  );
};

registerDialog("table", InsertTableDialog);
