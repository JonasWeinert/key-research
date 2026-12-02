// Columns for a text box (Home › Paragraph › Columns › More Columns…): the engine asks for it with
// the shape's `{count, spacing}` from `format.columns {}`. OK sends the fields that changed, so each
// selected text box keeps what wasn't touched (egui's dialogs/columns.rs).
import { useMemo, useState } from "react";
import { MeasureInput, NumberInput } from "@key/office-kit/dialogs/fields";
import { Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { columnsParams, num, seedOf } from "./params";

const ColumnsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = useMemo(() => {
    const p = seedOf(props);
    return { count: Math.max(1, Math.round(num(p.count) ?? 1)), spacing: Math.max(0, num(p.spacing) ?? 0) };
  }, [props]);
  const [count, setCount] = useState<number | null>(seed.count);
  const [spacing, setSpacing] = useState<number | null>(seed.spacing);
  return (
    <Sheet
      title="Columns"
      width={360}
      close={close}
      name="columns"
      onOk={async () => {
        const params = columnsParams(seed, { count, spacing });
        if (params) await editor.run("format.columns", params);
        close();
      }}
    >
      <Section>
        <Row label="Number">
          <NumberInput value={count} onChange={setCount} min={1} max={16} step={1} decimals={0} label="Number of columns" />
        </Row>
        <Row label="Spacing">
          <MeasureInput value={spacing} onChange={setSpacing} min={0} max={22 * 72} label="Spacing between columns" />
        </Row>
      </Section>
    </Sheet>
  );
};

registerDialog("columns", ColumnsDialog);
