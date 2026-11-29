// Review › Proofing › Thesaurus (`thesaurus`, also `review.thesaurus` run without a word): the
// selected word's (or the one at the caret's) meanings and synonyms from `review.thesaurus`; a
// synonym replaces the word (`review.replaceWord {with}`), Look Up reads another word.
// Review › Proofing › Dictionary (`dictionary`, `review.dictionary`): whether spelling has a
// dictionary for the language, and where it looks for one.
import { useEffect, useState } from "react";
import { query } from "@key/office-kit/dialogs/engine";
import { ListBox, TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Note, Row, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { arrOf, obj, seedOf, str } from "./params";

export interface Sense {
  word: string;
  synonyms: string[];
}

/** `review.thesaurus`'s answer as the word looked up and its senses (empty ones dropped). */
export function thesaurusOf(v: unknown): { word: string; senses: Sense[] } {
  const o = obj(v);
  const senses = arrOf(o.senses)
    .map((s) => ({ word: str(obj(s).word) ?? "", synonyms: arrOf(obj(s).synonyms).map((x) => str(x) ?? "").filter(Boolean) }))
    .filter((s) => s.synonyms.length);
  return { word: str(o.word) ?? "", senses };
}

const ThesaurusDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [word, setWord] = useState(str(seed.word) ?? (editor.state.selection.text ?? "").trim().split(/\s+/)[0] ?? "");
  const [result, setResult] = useState<{ word: string; senses: Sense[] } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const look = (w: string) => {
    setError(null);
    setPicked(null);
    query(editor, "review.thesaurus", w.trim() ? { word: w.trim() } : {}).then(
      (v) => {
        const r = thesaurusOf(v);
        setResult(r);
        if (r.word && !w.trim()) setWord(r.word);
      },
      (e: unknown) => (setResult({ word: w, senses: [] }), setError(e instanceof Error ? e.message : String(e))),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => look(word), []);

  const items = (result?.senses ?? []).flatMap((s, i) => s.synonyms.map((syn) => ({ value: `${i}:${syn}`, label: syn, detail: s.word !== result?.word ? s.word : undefined })));
  const chosen = picked?.replace(/^\d+:/, "") ?? null;
  return (
    <Sheet
      title="Thesaurus"
      width={420}
      close={close}
      name="thesaurus"
      okLabel="Insert"
      okDisabled={!chosen}
      error={error}
      onOk={async () => {
        if (!chosen) return;
        await editor.run("review.replaceWord", { with: chosen });
        close();
      }}
    >
      <Row label="Look up">
        <TextInput value={word} onChange={setWord} label="Look up" onEnterOwn />
        <Button onClick={() => look(word)}>Look Up</Button>
      </Row>
      <ListBox
        label="Synonyms"
        items={items}
        value={picked}
        onChange={setPicked}
        height={200}
        empty={result ? (result.word ? `No synonyms for “${result.word}”.` : "Select a word to look up.") : "Looking up…"}
      />
      <Note>Insert replaces the selected word, or the word at the cursor.</Note>
    </Sheet>
  );
};

/** `review.dictionary`'s answer as a sentence. */
export function dictionaryStatus(v: unknown): string {
  const o = obj(v);
  const lang = str(o.lang) ?? "this language";
  if (o.available === true) return `Spelling checks ${lang} with ${str(o.found) ?? "an installed dictionary"}.`;
  return `There's no spelling dictionary for ${lang}. Hunspell dictionaries (.aff and .dic) in these folders are used:`;
}

const DictionaryDialog: DialogComponent = ({ editor, close }) => {
  const [info, setInfo] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void query(editor, "review.dictionary", {}).then(setInfo, (e: unknown) => setError(e instanceof Error ? e.message : String(e))), [editor]);
  const folders = arrOf(obj(info).folders).map((f) => str(f) ?? "").filter(Boolean);
  return (
    <Sheet title="Dictionary" width={460} close={close} name="dictionary" okLabel="Close" noCancel onOk={close} error={error}>
      {info ? <Note>{dictionaryStatus(info)}</Note> : !error && <Note>Checking…</Note>}
      {obj(info).available !== true && folders.length > 0 && (
        <ul className="kpx-fmt-status">
          {folders.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
    </Sheet>
  );
};

registerDialog("thesaurus", ThesaurusDialog);
registerDialog("dictionary", DictionaryDialog);
