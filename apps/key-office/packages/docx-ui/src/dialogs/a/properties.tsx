// File › Info › Advanced Properties… (`customProperties`, egui forms.rs `CustomPropsForm`): the
// document's custom properties. Name and value, Add (or Modify the one with that name), Delete;
// OK runs one `file.properties {custom}` with what changed (a removed name maps to null).
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, Button, Field, Grid, ListBox, obj, query, Section, Sheet, str, TextInput } from "../shared";

interface Prop {
  name: string;
  value: string;
}

/** What `file.properties {custom}` needs to turn `from` into `to`: changed values, null for removed. */
export function customChanges(from: Prop[], to: Prop[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const p of to) if (from.find((x) => x.name === p.name)?.value !== p.value) out[p.name] = p.value;
  for (const p of from) if (!to.some((x) => x.name === p.name)) out[p.name] = null;
  return out;
}

const CustomProperties: DialogComponent = ({ editor, close }) => {
  const [start, setStart] = useState<Prop[] | null>(null);
  const [props, setProps] = useState<Prop[]>([]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void query(editor, "doc.props").then(
      (v) => {
        const list = arr(obj(v).custom).map((p) => ({ name: str(obj(p).name), value: str(obj(p).value) })).filter((p) => p.name);
        setStart(list);
        setProps(list);
      },
      (e) => setError(String(e instanceof Error ? e.message : e)),
    );
  }, [editor]);
  const existing = props.find((p) => p.name === name.trim());
  const sorted = useMemo(() => [...props].sort((a, b) => a.name.localeCompare(b.name)), [props]);
  const add = () => {
    const n = name.trim();
    if (!n) return;
    setProps((list) => (list.some((p) => p.name === n) ? list.map((p) => (p.name === n ? { name: n, value } : p)) : [...list, { name: n, value }]));
  };
  return (
    <Sheet
      title="Advanced Properties"
      subtitle="Custom properties"
      width={480}
      okDisabled={!start}
      onOk={async () => {
        const custom = start ? customChanges(start, props) : {};
        if (Object.keys(custom).length) await editor.run("file.properties", { custom });
        close();
      }}
      close={close}
      error={error}
      name="customProperties"
    >
      <Section plain>
        <Grid cols={2}>
          <Field label="Name">
            <TextInput value={name} onChange={setName} label="Name" placeholder="Status" onEnterOwn />
          </Field>
          <Field label="Value">
            <TextInput value={value} onChange={setValue} label="Value" onEnterOwn />
          </Field>
        </Grid>
        <div className="kdx-inline" style={{ justifyContent: "flex-end", marginTop: 8 }}>
          <Button disabled={!existing} onClick={() => existing && setProps((list) => list.filter((p) => p !== existing))}>
            Delete
          </Button>
          <Button disabled={!name.trim()} onClick={add}>
            {existing ? "Modify" : "Add"}
          </Button>
        </div>
      </Section>
      <Section title="Properties">
        <ListBox<string>
          label="Properties"
          items={sorted.map((p) => ({ value: p.name, label: p.name, detail: p.value }))}
          value={existing ? existing.name : null}
          onChange={(n) => {
            const p = props.find((x) => x.name === n);
            if (p) {
              setName(p.name);
              setValue(p.value);
            }
          }}
          height={160}
          empty="No custom properties."
        />
      </Section>
    </Sheet>
  );
};

registerDialog("customProperties", CustomProperties);
