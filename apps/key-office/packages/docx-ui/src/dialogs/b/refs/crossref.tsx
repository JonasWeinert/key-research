// Cross-reference (egui dialogs_refs/cross_ref.rs): modeless, so several references go in one after another.
import { useCallback, useEffect, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { Btn, Choice, ListBox, Row, Section, arr, dialog, engine, errorText, lacks, obj, str, type Option } from "../kit";
import { BUILT_IN_LABELS, Floating, captionLabels } from "./common";

const REF_TYPES: [string, string][] = [
  ["heading", "Heading"],
  ["bookmark", "Bookmark"],
  ["equation", "Equation"],
  ["figure", "Figure"],
  ["table", "Table"],
];

function shows(to: string): Option<string>[] {
  if (to === "heading")
    return [
      { value: "text", label: "Heading text" },
      { value: "page", label: "Page number" },
      { value: "aboveBelow", label: "Above/below" },
    ];
  if (to === "bookmark")
    return [
      { value: "text", label: "Bookmark text" },
      { value: "page", label: "Page number" },
      { value: "aboveBelow", label: "Above/below" },
    ];
  return [
    { value: "text", label: "Entire caption" },
    { value: "number", label: "Only label and number" },
    { value: "page", label: "Page number" },
    { value: "aboveBelow", label: "Above/below" },
  ];
}

/** The document's targets of `to` (insert.crossReference without a target lists them). */
export async function refTargets(editor: EditorController, to: string): Promise<string[]> {
  // Listing changes nothing, so its patch is not applied (applying it would re-run this on every list).
  const { value } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "insert.crossReference", params: { to } });
  return arr<unknown>(value).map((t) => str(t));
}

const CrossReference: DialogComponent = ({ editor, props, close }) => {
  const [types, setTypes] = useState<[string, string][]>(REF_TYPES);
  const [to, setTo] = useState(str(obj(props).to, "heading"));
  const [show, setShow] = useState("text");
  const [targets, setTargets] = useState<string[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rev = editor.state.rev;

  useEffect(() => {
    void captionLabels(editor).then((labels) => setTypes([...REF_TYPES, ...labels.filter((l) => !BUILT_IN_LABELS.includes(l)).map((l): [string, string] => [`label:${l}`, l])]));
  }, [editor]);

  // The list follows the document: read again when the type changes or the document does.
  const refresh = useCallback(async () => {
    try {
      const next = await refTargets(editor, to);
      setTargets((prev) => {
        setPicked((p) => {
          const kept = p != null ? prev[p] : undefined;
          const at = kept != null ? next.indexOf(kept) : -1;
          return at >= 0 ? at : next.length ? 0 : null;
        });
        return next;
      });
    } catch (e) {
      setError(errorText(e));
    }
  }, [editor, to]);
  useEffect(() => {
    void refresh();
  }, [refresh, rev]);

  const options = shows(to);
  const showValue = options.some((o) => o.value === show) ? show : "text";
  const insert = async () => {
    if (picked == null || targets[picked] == null) return;
    try {
      setError(null);
      await engine(editor, "insert.crossReference", { to, target: targets[picked], show: showValue });
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Floating title="Cross-reference" onClose={close} error={error} footer={<Btn variant="primary" disabled={picked == null} onClick={() => void insert()}>Insert</Btn>}>
      <Section>
        <Row label="Reference type">
          <Choice
            value={to}
            options={types.map(([value, label]) => ({ value, label }))}
            onChange={(v) => {
              setTo(v);
              setTargets([]);
              setPicked(null);
            }}
          />
        </Row>
        <Row label="Insert reference to">
          <Choice value={showValue} options={options} onChange={setShow} />
        </Row>
      </Section>
      <Section title="For which item">
        <ListBox
          label="For which item"
          items={targets.map((t, i) => ({ key: i, label: t }))}
          value={picked}
          onChange={setPicked}
          onActivate={() => void insert()}
          height={200}
          empty="Nothing of this type in the document."
        />
      </Section>
    </Floating>
  );
};

dialog("crossReference", CrossReference, { "insert.crossReference": lacks("target") });
