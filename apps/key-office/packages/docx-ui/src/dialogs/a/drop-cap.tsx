// Insert › Drop Cap › Drop Cap Options…: position (None, Dropped, In margin), font, lines to drop,
// distance from text. OK runs `insert.dropCap {position, lines, distance, font?}`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Combo, Field, Note, Grid, MeasureInput, NumberInput, num, obj, query, Section, Sheet, str } from "../shared";
import { formatState, useFonts } from "./insert-util";

type Position = "none" | "dropped" | "margin";

function PositionTile({ kind, active, onPick }: { kind: Position; active: boolean; onPick: () => void }) {
  const label = kind === "none" ? "None" : kind === "dropped" ? "Dropped" : "In margin";
  return (
    <button type="button" className="kdx-choice" aria-pressed={active} onClick={onPick}>
      <span className="kdx-dropcap" data-kind={kind} aria-hidden="true">
        {kind !== "none" && <b>W</b>}
        {[0, 1, 2, 3, 4].map((i) => (
          <i key={i} />
        ))}
      </span>
      {label}
    </button>
  );
}

const DropCapDialog: DialogComponent = ({ editor, close }) => {
  const [position, setPosition] = useState<Position>("dropped");
  const [font, setFont] = useState("");
  const [textFont, setTextFont] = useState("");
  const [lines, setLines] = useState(3);
  const [distance, setDistance] = useState(0);
  const fonts = useFonts(editor);

  useEffect(() => {
    void (async () => {
      const text = str((await formatState(editor)).font);
      setTextFont(text);
      try {
        // The paragraph's drop cap (host query; see the report: `dropCap.state`).
        const st = obj(await query(editor, "dropCap.state"));
        const pos = str(st.position);
        setPosition(pos === "none" || pos === "margin" || pos === "dropped" ? pos : "dropped");
        setFont(str(st.font) || str(st.textFont) || text);
        if (str(st.textFont)) setTextFont(str(st.textFont));
        setLines(Math.min(10, Math.max(1, num(st.lines, 3)!)));
        setDistance(Math.max(0, num(st.distance, 0)!));
      } catch {
        setFont(text);
      }
    })();
  }, [editor]);

  const params = () => {
    if (position === "none") return { position: "none" };
    const f = font.trim();
    return { position, lines: Math.min(10, Math.max(1, lines)), distance: Math.max(0, distance), font: f && f !== textFont ? f : null };
  };
  const off = position === "none";
  const enabled = editor.command("insert.dropCap");
  return (
    <Sheet
      title="Drop Cap"
      width={440}
      onOk={async () => {
        await editor.run("insert.dropCap", params());
        close();
      }}
      okDisabled={!enabled.enabled}
      close={close}
      name="dropCap"
    >
      {!enabled.enabled && <Note tone="warning">{enabled.reason ?? "This paragraph can't take a drop cap."}</Note>}
      <Section title="Position" plain>
        <div className="kdx-choices">
          {(["none", "dropped", "margin"] as Position[]).map((k) => (
            <PositionTile key={k} kind={k} active={position === k} onPick={() => setPosition(k)} />
          ))}
        </div>
      </Section>
      <Section title="Options">
        <Grid cols={1}>
          <Field label="Font:" disabled={off}>
            <Combo value={font} options={fonts} onChange={setFont} disabled={off} label="Font" />
          </Field>
        </Grid>
        <Grid cols={2}>
          <Field label="Lines to drop:" disabled={off}>
            <NumberInput value={lines} min={1} max={10} step={1} decimals={0} disabled={off} onChange={(v) => v !== null && setLines(v)} label="Lines to drop" />
          </Field>
          <Field label="Distance from text:" disabled={off}>
            <MeasureInput value={distance} min={0} max={22 * 72} disabled={off} onChange={(v) => v !== null && setDistance(v)} label="Distance from text" />
          </Field>
        </Grid>
      </Section>
    </Sheet>
  );
};

registerDialog("dropCap", DropCapDialog);
