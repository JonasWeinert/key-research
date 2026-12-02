// Compress Pictures (Picture Format › Adjust): the resolution pictures are kept at, whether
// cropped-away parts are deleted, and whether only the selected pictures are compressed. OK runs
// `picture.compress {ppi, deleteCropped, all}` and says how much smaller the presentation got.
import { useState } from "react";
import { Check, Radios } from "@key/office-kit/dialogs/fields";
import { Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { targetIds } from "./common";
import { num, obj } from "./params";

const RESOLUTIONS: [number, string][] = [
  [330, "HD (330 ppi): good quality for high-definition displays"],
  [220, "Print (220 ppi): excellent quality on most printers and screens"],
  [150, "Web (150 ppi): good for web pages and projectors"],
  [96, "E-mail (96 ppi): minimize document size for sharing"],
];

const kb = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** What Compress Pictures did, for the notice. */
export function compressSummary(v: unknown): string {
  const o = obj(v);
  const n = num(o.pictures) ?? 0;
  const before = num(o.before) ?? 0;
  const after = num(o.after) ?? 0;
  if (!n) return "No pictures needed compressing.";
  const saved = before > after ? `, ${kb(before)} → ${kb(after)}` : "";
  return `Compressed ${n === 1 ? "1 picture" : `${n} pictures`}${saved}.`;
}

const PictureCompressDialog: DialogComponent = ({ editor, close }) => {
  const hasPicture = targetIds(editor).length > 0;
  const [only, setOnly] = useState(hasPicture);
  const [deleteCropped, setDeleteCropped] = useState(true);
  const [ppi, setPpi] = useState(220);
  return (
    <Sheet
      title="Compress Pictures"
      width={460}
      close={close}
      name="pictureCompress"
      onOk={async () => {
        const v = await editor.run("picture.compress", { ppi, deleteCropped, all: !only });
        editor.host.notify?.(compressSummary(v), "info");
        close();
      }}
    >
      <Section title="Compression options">
        <Check checked={only} onChange={setOnly} disabled={!hasPicture} label="Apply only to this picture" />
        <Check checked={deleteCropped} onChange={setDeleteCropped} label="Delete cropped areas of pictures" />
      </Section>
      <Section title="Resolution">
        <Radios value={ppi} onChange={setPpi} options={RESOLUTIONS.map(([value, label]) => ({ value, label }))} />
      </Section>
    </Sheet>
  );
};

registerDialog("pictureCompress", PictureCompressDialog);
