// Thesaurus pane (Review › Thesaurus, ⇧F7: synonyms of the word at the caret). Spelling & Grammar
// is the office kit's pane, shared with the deck editor (src/proofing).
import { useEffect, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand, useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { PaneSection, Placeholder, pane, read } from "./kit";

function Thesaurus({ editor }: { editor: EditorController }) {
  const selection = useEditorState((s) => s.selection);
  const [data, setData] = useState<{ word: string; synonyms: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      read<{ word: string; synonyms: string[] }>(editor, "review.thesaurus", {}).then(
        (d) => live && (setData(d), setError(null)),
        (e) => live && setError(errorText(e)),
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [editor, selection]);
  if (error) return <Placeholder>{error}</Placeholder>;
  if (!data) return null;
  if (!data.word) return <Placeholder>Put the caret in a word to see its synonyms.</Placeholder>;
  return (
    <PaneSection title={data.word} count={data.synonyms.length}>
      {data.synonyms.length === 0 && <Placeholder>No synonyms found.</Placeholder>}
      {data.synonyms.map((w) => (
        <button key={w} type="button" className="kdxp-row" title={`Replace “${data.word}” with “${w}”`} onClick={async () => {
            try {
              if (editor.state.selection.collapsed) await engine(editor, "select.word");
              await engine(editor, "text.insert", { text: w });
            } catch (e) {
              setError(errorText(e));
            }
          }}>
          <span className="kdxp-grow">{w}</span>
          <small>Insert</small>
        </button>
      ))}
    </PaneSection>
  );
}

pane({ id: "thesaurus", title: "Thesaurus", side: "right", width: 250, component: Thesaurus });
registerUiCommand("review.thesaurus", (editor) => editor.togglePane("thesaurus"));
