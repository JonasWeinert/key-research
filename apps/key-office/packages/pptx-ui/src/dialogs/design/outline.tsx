// Home › New Slide › Slides from Outline… (`outline`, also `slide.fromOutline` without text): an
// outline typed, pasted or read from a text or Markdown file becomes slides after the current one
// (unindented lines are titles, indented lines bullets; in Markdown, headings and list items).
import { useState } from "react";
import { Check, TextArea } from "@key/office-kit/dialogs/fields";
import { Button, Note, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { bool, str } from "@key/office-kit/dialogs/engine";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { browse, errorOf, seedOf } from "./common";

export const isMarkdownName = (name: string) => /\.(md|markdown|mdown|mkd)$/i.test(name);

const OutlineDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [text, setText] = useState(str(seed.text));
  const [markdown, setMarkdown] = useState(bool(seed.markdown));
  const [file, setFile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet
      title="Slides from Outline"
      width={540}
      okLabel="Insert"
      okDisabled={!text.trim()}
      onOk={async () => {
        const made = (await editor.run("slide.fromOutline", { text, markdown })) as { slides?: number } | undefined;
        // The engine answers how many slides it made; none (some decks' layouts) isn't an error there.
        if (made && made.slides === 0) throw new Error("No slides were made from this outline with this presentation's layouts.");
        close();
      }}
      footerStart={
        <Button
          onClick={() => {
            setError(null);
            browse(".txt,.md,.markdown,.text,text/plain,text/markdown").then(
              async ([f]) => {
                if (!f) return;
                setText(await f.text());
                setFile(f.name);
                setMarkdown(isMarkdownName(f.name));
              },
              (e) => setError(errorOf(e)),
            );
          }}
        >
          Open File…
        </Button>
      }
      close={close}
      error={error}
      name="outline"
    >
      <Section title={file ? `Outline from ${file}` : "Outline"}>
        <div
          onKeyDownCapture={(e) => {
            // Tab indents (a bullet) instead of leaving the field; Shift-Tab still moves focus back.
            const t = e.target;
            if (e.key !== "Tab" || e.shiftKey || !(t instanceof HTMLTextAreaElement)) return;
            e.preventDefault();
            const [a, b] = [t.selectionStart, t.selectionEnd];
            setText(text.slice(0, a) + "\t" + text.slice(b));
            requestAnimationFrame(() => t.setSelectionRange(a + 1, a + 1));
          }}
        >
          <TextArea value={text} onChange={setText} rows={12} label="Outline" placeholder={"Slide title\n\tFirst bullet\n\tSecond bullet\nNext slide title"} />
        </div>
        <Check checked={markdown} onChange={setMarkdown} label="Read as Markdown (headings are slides, list items bullets)" />
      </Section>
      <Note>Lines that start at the margin become slide titles; indented lines become bullets.</Note>
    </Sheet>
  );
};

registerDialog("outline", OutlineDialog);
