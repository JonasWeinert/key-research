// Paste Special, every editor's: the formats the clipboard can be pasted as, with what each does.
// Which formats apply (and the clipboard payload they paste) and what OK runs come from the
// editor's binding.
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { errorText, Note, Radios, Section, Sheet } from "../index";

/** One way to paste. */
export interface PasteFormat {
  id: string;
  label: string;
  hint?: string;
  /** Offered but not possible with what's on the clipboard. */
  disabled?: boolean;
}

/** What the clipboard can be pasted as, and what pasting needs (the clipboard's contents). */
export interface PasteChoices {
  formats: PasteFormat[];
  payload?: unknown;
  /** The format picked at first (default: the first enabled). */
  initial?: string;
}

/** What an editor's Paste Special can do. */
export interface PasteSpecialBinding {
  /** The formats: from the request's props at once, else read (null while reading). */
  given?: (props?: Record<string, unknown>) => PasteChoices | null;
  load: (editor: EditorController, props?: Record<string, unknown>) => Promise<PasteChoices>;
  apply: (editor: EditorController, format: string, payload: unknown) => Promise<void>;
}

const firstEnabled = (c: PasteChoices) => Math.max(0, c.initial ? c.formats.findIndex((f) => f.id === c.initial) : c.formats.findIndex((f) => !f.disabled));

export function PasteSpecialBody({ editor, props, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: PasteSpecialBinding }) {
  const given = binding.given?.(props) ?? null;
  const [choices, setChoices] = useState<PasteChoices | null>(given);
  const [choice, setChoice] = useState(() => (given ? firstEnabled(given) : 0));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const now = binding.given?.(props) ?? null;
    if (now) {
      setChoices(now);
      return;
    }
    let live = true;
    void (async () => {
      try {
        const c = await binding.load(editor, props);
        if (!live) return;
        setChoices(c);
        setChoice(firstEnabled(c));
      } catch (e) {
        if (!live) return;
        setError(errorText(e));
        setChoices({ formats: [] });
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props]);
  const formats = choices?.formats ?? null;
  const chosen = formats?.[choice];
  return (
    <Sheet
      title="Paste Special"
      width={440}
      onOk={
        formats && formats.length
          ? async () => {
              if (!chosen || chosen.disabled) return;
              await binding.apply(editor, chosen.id, choices?.payload);
              close();
            }
          : undefined
      }
      okDisabled={!chosen || chosen.disabled}
      cancelLabel={formats && !formats.length ? "Close" : "Cancel"}
      close={close}
      error={error}
      name="pasteSpecial"
    >
      {formats === null ? (
        <Note>Reading the clipboard…</Note>
      ) : formats.length === 0 ? (
        <Note>The clipboard is empty.</Note>
      ) : (
        <>
          <Section title="Paste as:">
            <div className="kdx-pad">
              <Radios value={choice} options={formats.map((f, i) => ({ value: i, label: f.label, disabled: f.disabled }))} onChange={setChoice} />
            </div>
          </Section>
          {chosen?.hint && (
            <Section title="Result" plain>
              <Note>{chosen.hint}</Note>
            </Section>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Registers Paste Special under `id`. */
export function registerPasteSpecialDialog(registry: EditorRegistry, id: string, binding: PasteSpecialBinding): void {
  const Dialog: DialogComponent = ({ editor, props, close }) => <PasteSpecialBody editor={editor} props={props} close={close} binding={binding} />;
  registry.registerDialog(id, Dialog);
}
