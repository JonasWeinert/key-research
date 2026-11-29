// Macros (egui macros.rs): the recorded macros by name; Run, Delete, Record… / Stop Recording.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { DialogComponent } from "../../../state/editor";
import { arr, Btn, dialog, engine, errorText, ListBox, obj, Row, Section, Sheet, str, TextField, useAsync } from "../kit";

const Macros: DialogComponent = ({ editor, props, close }) => {
  // `ui.dialog {name: "macros"}` names the dialog, not a macro.
  const [name, setName] = useState(str(props?.name) === "macros" ? "" : str(props?.name));
  const [error, setError] = useState<string | null>(null);
  const recording = useSyncExternalStore(editor.subscribe, () => editor.state.commands["tools.recordMacro"]?.checked === true);
  useEffect(() => void editor.refreshStates(["tools.recordMacro"]).catch(() => {}), [editor]);
  const list = useAsync(async () => obj(await engine(editor, "tools.macros", {})), []);
  const names = Object.keys(list.data ?? {}).sort((a, b) => a.localeCompare(b));
  const trimmed = name.trim();
  const exists = names.includes(trimmed);
  const steps = exists ? arr(list.data?.[trimmed]).length : 0;

  const act = async (id: string, params: unknown, closeAfter = false) => {
    try {
      setError(null);
      await engine(editor, id, params);
      if (closeAfter) close();
      else list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Sheet
      title="Macros"
      size="md"
      onCancel={close}
      cancelLabel="Close"
      error={error}
      extra={
        <>
          <Btn disabled={!exists} variant="danger" onClick={() => act("tools.macros", { delete: trimmed }).then(() => setName(""))}>
            Delete
          </Btn>
          {recording ? (
            <Btn onClick={() => act("tools.recordMacro", {})}>Stop Recording</Btn>
          ) : (
            <Btn disabled={!trimmed} onClick={() => act("tools.recordMacro", { name: trimmed }, true)}>
              Record…
            </Btn>
          )}
          <Btn variant="primary" disabled={!exists || recording} title={recording ? "Stop recording first" : undefined} onClick={() => act("tools.macros", { run: trimmed }, true)}>
            Run
          </Btn>
        </>
      }
    >
      <Section>
        <Row label="Macro name">
          <TextField value={name} onChange={setName} data-autofocus />
        </Row>
      </Section>
      <Section title="Macros in this document">
        <ListBox
          items={names.map((n) => ({ key: n, label: n, detail: `${arr(list.data?.[n]).length} steps` }))}
          value={exists ? trimmed : null}
          onChange={setName}
          onActivate={(n) => !recording && act("tools.macros", { run: n }, true)}
          height={200}
          label="Macros"
          empty="There are no macros yet. Record one to add it here."
        />
      </Section>
      {exists && <p className="kdxb-note">{steps} recorded {steps === 1 ? "step" : "steps"}.</p>}
    </Sheet>
  );
};

dialog("macros", Macros, { "tools.macros": (p) => !["run", "define", "delete"].some((k) => p != null && (p as Record<string, unknown>)[k] != null) });
