// The master views' placeholder choices as small check dialogs: Slide Master › Master Layout
// (`master.placeholders {title, footers}`), Handout Master › Placeholders (`handout.placeholders`)
// and Notes Master › Placeholders (`notes.placeholders`). Each starts from the placeholders the
// master or layout has (egui's ribbon/masters.rs); OK sends the ones that changed.
import { useEffect, useState } from "react";
import { Check } from "@key/office-kit/dialogs/fields";
import { Note, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { surfacePlaceholderKinds } from "./common";
import { changedOnly, placeholderKeys } from "./params";
import "./format.css";

interface Spec {
  title: string;
  command: string;
  note: string;
  items: [string, string][];
}

const SPECS: Record<string, Spec> = {
  masterLayout: { title: "Master Layout", command: "master.placeholders", note: "Placeholders on this master or layout:", items: [["title", "Title"], ["footers", "Footers (date, footer, slide number)"]] },
  handoutPlaceholders: { title: "Handout Placeholders", command: "handout.placeholders", note: "Placeholders on the handout master:", items: [["header", "Header"], ["date", "Date"], ["footer", "Footer"], ["pageNumber", "Page Number"]] },
  notesPlaceholders: { title: "Notes Placeholders", command: "notes.placeholders", note: "Placeholders on the notes master:", items: [["header", "Header"], ["slideImage", "Slide Image"], ["footer", "Footer"], ["date", "Date"], ["body", "Body"], ["pageNumber", "Page Number"]] },
};

const placeholders = (id: string): DialogComponent =>
  function PlaceholdersDialog({ editor, close }) {
    const spec = SPECS[id];
    const all = Object.fromEntries(spec.items.map(([k]) => [k, true])) as Record<string, boolean>;
    const [seed, setSeed] = useState<Record<string, boolean> | null>(null);
    const [now, setNow] = useState(all);
    const [loading, setLoading] = useState(true);
    useEffect(() => {
      let live = true;
      surfacePlaceholderKinds(editor).then((kinds) => {
        if (!live) return;
        setLoading(false);
        if (!kinds) return;
        const have = placeholderKeys(kinds);
        const s = Object.fromEntries(spec.items.map(([k]) => [k, have.has(k)]));
        setSeed(s);
        setNow(s);
      });
      return () => {
        live = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <Sheet
        title={spec.title}
        width={360}
        presentation="dialog"
        close={close}
        name={id}
        okDisabled={loading}
        onOk={async () => {
          const params = changedOnly(seed, now);
          if (params) await editor.run(spec.command, params);
          close();
        }}
      >
        <p className="kpx-fmt-status">{spec.note}</p>
        <div className="kdx-checks" style={{ ["--kdx-check-cols" as string]: spec.items.length > 2 ? 2 : 1 }}>
          {spec.items.map(([k, label]) => (
            <Check key={k} checked={now[k]} onChange={(v) => setNow((n) => ({ ...n, [k]: v }))} label={label} />
          ))}
        </div>
        {!loading && !seed && <Note>Every checked placeholder is shown, every unchecked one removed.</Note>}
      </Sheet>
    );
  };

for (const id of Object.keys(SPECS)) registerDialog(id, placeholders(id));
