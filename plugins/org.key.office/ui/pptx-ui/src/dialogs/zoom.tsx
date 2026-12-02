// View › Zoom: Fit or a zoom from the presets or typed (PowerPoint's Zoom dialog).
import { useState } from "react";
import { NumberInput, Radios } from "@key/office-kit/dialogs/fields";
import { Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { EditorController } from "@key/office-kit/state/editor";
import { registerDialog, type PptxController } from "../state/controller";

const PRESETS = [400, 300, 200, 100, 66, 50, 33];

function ZoomDialog({ editor, close }: { editor: EditorController; close: () => void }) {
  const d = editor as PptxController;
  const start = d.chrome.mode === "sorter" ? Math.round(d.chrome.sorterSize / 2) : Math.round(d.chrome.shownZoom * 100);
  const [choice, setChoice] = useState<string>(PRESETS.includes(start) ? String(start) : "custom");
  const [pct, setPct] = useState<number | null>(start);
  return (
    <Sheet
      title="Zoom"
      width={340}
      close={close}
      onOk={async () => {
        if (choice === "fit") await editor.run("view.fit");
        else await editor.run("view.zoom", { value: choice === "custom" ? (pct ?? 100) : Number(choice) });
        close();
      }}
    >
      <Section title="Zoom to">
        <Radios
          value={choice}
          onChange={(v) => {
            setChoice(v);
            if (v !== "fit" && v !== "custom") setPct(Number(v));
          }}
          options={[{ value: "fit", label: "Fit" }, ...PRESETS.map((p) => ({ value: String(p), label: `${p}%` })), { value: "custom", label: "Percent" }]}
        />
        <NumberInput value={pct} onChange={(v) => { setPct(v); setChoice("custom"); }} min={10} max={400} step={1} decimals={0} suffix="%" label="Percent" />
      </Section>
    </Sheet>
  );
}

registerDialog("zoom", ZoomDialog);
