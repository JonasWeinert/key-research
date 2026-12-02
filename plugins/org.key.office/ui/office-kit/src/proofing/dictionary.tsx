// Custom Dictionary (Review › Language › Custom Dictionary…, a deck's `review.dictionary`): Key's
// one user dictionary, which every document and deck reads and Add to Dictionary writes
// (`proof.dictionary`): its words, Add, and Remove.
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController } from "../state/editor";
import { Btn, dialog, errorText, ListBox, Note, Row, Section, Sheet, TextField } from "../dialogs/form";

/** A word Add can take: one word, no spaces (the host says so too). */
export const dictionaryWord = (w: string) => {
  const t = w.trim();
  return t && !/\s/.test(t) && [...t].length <= 64 ? t : null;
};

async function words(editor: EditorController, change: { add?: string[]; remove?: string[] } = {}) {
  return editor.client.run("proof.dictionary", { doc: editor.state.doc, ...change });
}

export const DictionaryDialog: DialogComponent = ({ editor, close }) => {
  const [list, setList] = useState<string[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [word, setWord] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const change = async (c: { add?: string[]; remove?: string[] } = {}) => {
    try {
      setError(null);
      const r = await words(editor, c);
      setList(r.words);
      setFile(r.file);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  useEffect(() => {
    void change();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  const ok = dictionaryWord(word);
  const add = async () => ok && (await change({ add: [ok] })) && setWord("");
  return (
    <Sheet title="Custom Dictionary" onCancel={close} cancelLabel="Close" error={error}>
      <Section title="Words in Key's dictionary" note="Add to Dictionary on a misspelt word puts it here, for every document and presentation.">
        <ListBox label="Words" items={(list ?? []).map((w) => ({ key: w, label: w }))} value={picked} onChange={setPicked} height={200} empty={list ? "No words yet" : "Reading…"} />
        <Row>
          <TextField value={word} onChange={setWord} placeholder="New word" aria-label="New word" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void add())} data-enter />
          <Btn size="small" disabled={!ok} onClick={() => void add()}>
            Add
          </Btn>
          <Btn size="small" disabled={!picked} onClick={() => picked && void change({ remove: [picked] }).then(() => setPicked(null))}>
            Remove
          </Btn>
        </Row>
      </Section>
      {file ? <Note>Saved in {file}</Note> : <Note>The words are kept until Key quits.</Note>}
    </Sheet>
  );
};

/** Registers the dialog for every editor (the office kit's registry), and a deck's `review.dictionary`. */
export function registerDictionaryDialog(): void {
  dialog("dictionary", DictionaryDialog, { "review.dictionary": () => true });
}
registerDictionaryDialog();
