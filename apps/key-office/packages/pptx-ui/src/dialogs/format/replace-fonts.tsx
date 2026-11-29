// Replace Font (Home › Editing › Replace › Replace Fonts…): one of the presentation's fonts
// (`font.used`) for another, everywhere it is used. Stays open after Replace, as PowerPoint's
// does, so several fonts can be replaced in a row (egui's `dlg_replace_fonts`).
import { useEffect, useState } from "react";
import { query } from "@key/office-kit/dialogs/engine";
import { Combo, Select } from "@key/office-kit/dialogs/fields";
import { Note, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { loadFonts } from "@key/office-kit/ribbon/controls";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { num, obj, seedOf, str } from "./params";

const ReplaceFontsDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [used, setUsed] = useState<string[]>([]);
  const [fonts, setFonts] = useState<string[]>([]);
  const [from, setFrom] = useState(str(seed.from) ?? "");
  const [to, setTo] = useState(str(seed.to) ?? "");
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () =>
    query<unknown>(editor, "font.used")
      .then((v) => {
        const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
        setUsed(list);
        setFrom((f) => (f && list.includes(f) ? f : (list[0] ?? "")));
      })
      .catch(() => setUsed([]));
  useEffect(() => {
    void reload();
    void loadFonts(editor).then(setFonts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replace = async () => {
    const target = to.trim();
    if (!from || !target || busy) return;
    setBusy(true);
    try {
      const v = await editor.run("font.replace", { from, to: target });
      const n = num(obj(v).replaced) ?? 0;
      setResult(n === 0 ? `“${from}” isn't set directly anywhere in this presentation.` : `Replaced “${from}” with “${target}”${n > 1 ? ` in ${n} places` : ""}.`);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Replace Font"
      width={420}
      close={close}
      name="replaceFonts"
      okLabel="Replace"
      okDisabled={!from || !to.trim() || from === to.trim() || busy}
      cancelLabel="Close"
      onOk={replace}
    >
      <Section>
        <Row label="Replace">
          <Select value={from || null} options={used.length ? used : [["", "No fonts"]]} onChange={setFrom} disabled={!used.length} width="100%" label="Font to replace" />
        </Row>
        <Row label="With">
          <Combo value={to} onChange={setTo} options={fonts} placeholder="Font name" width="100%" label="Replacement font" />
        </Row>
      </Section>
      {result && <Note>{result}</Note>}
    </Sheet>
  );
};

registerDialog("replaceFonts", ReplaceFontsDialog);
