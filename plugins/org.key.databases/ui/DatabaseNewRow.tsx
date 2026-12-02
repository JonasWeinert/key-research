import { Button, Input } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { DatabaseAddMenu } from "./DatabaseAddMenu";

/** An empty table can start its first row without a separate click. */
export function DatabaseNewRow({ empty, focused, onCreate, onAddFromLibrary }: { empty: boolean; focused: boolean; onCreate: (title?: string) => void | Promise<boolean>; onAddFromLibrary: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const submitted = useRef(false);
  const [draft, setDraft] = useState("");
  useEffect(() => { if (!empty) { submitted.current = false; setDraft(""); } }, [empty]);
  useEffect(() => {
    if (empty && focused && document.activeElement === document.body) input.current?.focus();
  }, [empty, focused]);
  const create = (title?: string) => {
    if (submitted.current) return;
    submitted.current = true;
    const result = onCreate(title);
    if (result) void result.then(success => { if (!success) submitted.current = false; }, () => { submitted.current = false; });
  };
  if (!empty) return <div className="key-db-new-row-wrap"><Button type="button" className="key-db-new-row" aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => onCreate()}><Icon name="plus" size={13} /> New</Button><DatabaseAddMenu label="New row options" onAddFromLibrary={onAddFromLibrary} /></div>;
  return <div className="key-db-new-row key-db-new-row-input">
    <Icon name="plus" size={13} />
    <Input ref={input} aria-label="New row title" aria-keyshortcuts="Meta+Enter Control+Enter" placeholder="New" value={draft}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={event => { composing.current = false; if (event.currentTarget.value) create(event.currentTarget.value); }}
      onChange={event => { setDraft(event.target.value); if (!composing.current && event.target.value) create(event.target.value); }}
      onKeyDown={event => { if (event.key === "Enter" && !composing.current) { event.preventDefault(); create(draft || undefined); } }} />
    <DatabaseAddMenu label="New row options" onAddFromLibrary={onAddFromLibrary} />
  </div>;
}
