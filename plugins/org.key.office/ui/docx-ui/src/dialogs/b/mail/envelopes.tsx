// Envelopes and Labels (egui dialogs_layout/print.rs).
import { useState } from "react";
import type { DialogComponent } from "../../../state/editor";
import { Btn, Check, Choice, dialog, engine, noSettings, num, NumField, obj, arr, Radios, Row, Section, Sheet, TextArea, useAsync, useRun } from "../kit";

/** Envelope sizes as the engine knows them: name, width, height (points). */
const ENVELOPE_SIZES: [string, number, number][] = [
  ["Envelope #10", 684, 297],
  ["Envelope #9", 639, 279],
  ["Envelope Monarch", 540, 279],
  ["Envelope DL", 623.6, 311.8],
  ["Envelope C4", 918.4, 649.1],
  ["Envelope C5", 649.1, 459.2],
  ["Envelope C6", 459.2, 323.1],
  ["Envelope B5", 708.7, 498.9],
];

const MM = 72 / 25.4;
/** Label sheets as the engine knows them. */
const LABEL_PRODUCTS = [
  { id: "letter-3x10", kind: "address", paper: "Letter", cols: 3, rows: 10, width: 189, height: 72 },
  { id: "letter-2x10", kind: "address", paper: "Letter", cols: 2, rows: 10, width: 288, height: 72 },
  { id: "letter-2x7", kind: "address", paper: "Letter", cols: 2, rows: 7, width: 288, height: 96 },
  { id: "letter-2x5", kind: "shipping", paper: "Letter", cols: 2, rows: 5, width: 288, height: 144 },
  { id: "letter-4x20", kind: "return", paper: "Letter", cols: 4, rows: 20, width: 126, height: 36 },
  { id: "a4-3x7", kind: "address", paper: "A4", cols: 3, rows: 7, width: 63.5 * MM, height: 38.1 * MM },
  { id: "a4-2x7", kind: "address", paper: "A4", cols: 2, rows: 7, width: 99.1 * MM, height: 38.1 * MM },
  { id: "a4-3x8", kind: "address", paper: "A4", cols: 3, rows: 8, width: 63.5 * MM, height: 33.9 * MM },
  { id: "a4-2x4", kind: "shipping", paper: "A4", cols: 2, rows: 4, width: 99.1 * MM, height: 67.7 * MM },
];

const nf = (n: number, d: number) => n.toLocaleString(undefined, { maximumFractionDigits: d });

/** `DL   110 × 220 mm` / `#10   4.13 × 9.5 in`. */
function envelopeLabel([name, w, h]: [string, number, number]): string {
  const short = name.replace(/^Envelope /, "");
  if (short.startsWith("#") || short === "Monarch") return `${short}   ${nf(h / 72, 2)} × ${nf(w / 72, 2)} in`;
  return `${short}   ${nf(Math.round(h / MM), 0)} × ${nf(Math.round(w / MM), 0)} mm`;
}

function productLabel(p: (typeof LABEL_PRODUCTS)[number]): string {
  const kind = p.kind === "shipping" ? "Shipping labels" : p.kind === "return" ? "Return address labels" : "Address labels";
  const size = p.paper === "A4" ? `${nf(p.width / MM, 1)} × ${nf(p.height / MM, 1)} mm` : `${nf(p.width / 72, 3)}″ × ${nf(p.height / 72, 3)}″`;
  return `${kind}, ${p.cols} × ${p.rows}, ${size} (${p.paper})`;
}

const selectedText = (text: string | undefined) => (text ?? "").trim().replace(/\r\n?/g, "\n");

const Envelopes: DialogComponent = ({ editor, close }) => {
  const [delivery, setDelivery] = useState(() => selectedText(editor.state.selection.collapsed ? "" : editor.state.selection.text));
  const [ret, setRet] = useState("");
  const [omit, setOmit] = useState(false);
  const [size, setSize] = useState(0);
  const { run, error } = useRun(editor, close);
  const params = (add: boolean) => ({ delivery, return: omit ? "" : ret, size: ENVELOPE_SIZES[size][0], add });
  const ready = !!delivery.trim();
  const [, w, h] = ENVELOPE_SIZES[size];
  return (
    <Sheet
      title="Envelopes"
      size="lg"
      onCancel={close}
      onAccept={() => run("mailings.envelopes", params(true))}
      acceptLabel="Add to Document"
      acceptDisabled={!ready}
      extra={<Btn disabled={!ready} onClick={() => void run("mailings.envelopes", params(false))}>New Document</Btn>}
      error={error}
    >
      <div className="kdxb-split" data-ratio="2-1">
        <div>
          <Section title="Delivery address">
            <div style={{ padding: 8 }}>
              <TextArea value={delivery} onChange={setDelivery} rows={4} data-autofocus />
            </div>
          </Section>
          <Section title="Return address">
            <div style={{ padding: 8 }}>
              <TextArea value={ret} onChange={setRet} rows={3} disabled={omit} />
            </div>
            <Row>
              <Check checked={omit} onChange={setOmit} label="Omit" />
            </Row>
          </Section>
          <Section>
            <Row label="Envelope size">
              <Choice value={size} options={ENVELOPE_SIZES.map((s, i) => ({ value: i, label: envelopeLabel(s) }))} onChange={setSize} />
            </Row>
          </Section>
        </div>
        <Section title="Preview">
          <div style={{ padding: 12, display: "grid", placeItems: "center" }}>
            <div style={{ position: "relative", width: "100%", aspectRatio: `${w} / ${h}`, background: "var(--kx-bg-raised)", boxShadow: "var(--kx-shadow-card)", borderRadius: 3, fontSize: 7, lineHeight: 1.25, overflow: "hidden" }}>
              {!omit && <div style={{ position: "absolute", left: "5%", top: "7%", whiteSpace: "pre", color: "var(--kx-text-2)" }}>{ret}</div>}
              <div style={{ position: "absolute", left: "42%", top: "48%", whiteSpace: "pre" }}>{delivery}</div>
            </div>
          </div>
        </Section>
      </div>
    </Sheet>
  );
};

const Labels: DialogComponent = ({ editor, close }) => {
  const merge = useAsync(async () => {
    const m = obj(await engine(editor, "mailings.editRecipients", {}));
    return num(m.records) || arr(m.rows).length;
  }, []);
  const hasRecipients = (merge.data ?? 0) > 0;
  const [text, setText] = useState(() => selectedText(editor.state.selection.collapsed ? "" : editor.state.selection.text));
  const [product, setProduct] = useState(0);
  const [single, setSingle] = useState(false);
  const [row, setRow] = useState(1);
  const [col, setCol] = useState(1);
  const [perRecipient, setPerRecipient] = useState<boolean | null>(null);
  const recipients = perRecipient ?? hasRecipients;
  const p = LABEL_PRODUCTS[product];
  const fromRecipients = hasRecipients && recipients && !single;
  const { run, error } = useRun(editor, close);
  const params: Record<string, unknown> = { text, product: p.id, fromRecipients };
  if (single) params.single = { row: Math.min(row, p.rows), col: Math.min(col, p.cols) };
  return (
    <Sheet title="Labels" size="md" onCancel={close} onAccept={() => run("mailings.labels", params)} acceptLabel="New Document" acceptDisabled={!fromRecipients && !text.trim()} error={error}>
      {hasRecipients && (
        <Section>
          <Row>
            <Check checked={recipients} onChange={setPerRecipient} label="One label per recipient" />
          </Row>
        </Section>
      )}
      <Section title="Address">
        <div style={{ padding: 8 }}>
          <TextArea value={text} onChange={setText} rows={4} disabled={fromRecipients} data-autofocus />
        </div>
      </Section>
      <Section>
        <Row label="Label">
          <Choice value={product} options={LABEL_PRODUCTS.map((x, i) => ({ value: i, label: productLabel(x) }))} onChange={(i) => (setProduct(i), setRow(1), setCol(1))} />
        </Row>
      </Section>
      <Section title="Print">
        <Row>
          <Radios value={single ? 1 : 0} onChange={(v) => setSingle(v === 1)} options={[{ value: 0, label: "Full page of the same label" }, { value: 1, label: "Single label" }]} />
        </Row>
        <Row label="Row" disabled={!single}>
          <NumField value={row} min={1} max={p.rows} digits={0} disabled={!single} onChange={setRow} />
          <span className="kdxb-muted">Column</span>
          <NumField value={col} min={1} max={p.cols} digits={0} disabled={!single} onChange={setCol} />
        </Row>
      </Section>
    </Sheet>
  );
};

dialog("envelopes", Envelopes, { "mailings.envelopes": noSettings });
dialog("labels", Labels, { "mailings.labels": noSettings });
