// Customize Keyboard (egui customize_keyboard.rs over craft's ShortcutsDialog, CommandLists layout):
// categories, commands (by label), the command's current keys, a box that takes the new key, and
// Assign / Remove / Reset All. Every change runs `tools.customizeKeyboard` at once.
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { arr, Btn, dialog, engine, errorText, ListBox, obj, Row, Section, Sheet, str, TextField } from "../kit";

/** Ribbon tab order for the category list; other locations follow alphabetically. */
export const TAB_ORDER = ["File", "Home", "Insert", "Draw", "Design", "Layout", "References", "Mailings", "Review", "View", "Developer", "Help"];

export function categories(editor: EditorController): string[] {
  const seen = new Set<string>();
  for (const c of editor.commandList) {
    const tab = c.location.split(" › ")[0];
    if (tab) seen.add(tab);
  }
  const tabs = TAB_ORDER.filter((t) => seen.has(t));
  const other = [...seen].filter((t) => !TAB_ORDER.includes(t)).sort((a, b) => a.localeCompare(b));
  return [...tabs, ...other];
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** `Mod+Shift+K` as the platform writes it (⌘⇧K on macOS). */
export function prettyKey(key: string): string {
  if (!isMac) return key.replace(/\bMod\b/g, "Ctrl");
  const sym: Record<string, string> = { Mod: "⌘", Cmd: "⌘", Meta: "⌘", Ctrl: "⌃", Control: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧" };
  return key
    .split("+")
    .map((p) => sym[p] ?? p)
    .join("");
}

/** A key press as the engine's portable chord text; `null` while only modifiers are down. */
function chordOf(e: KeyboardEvent): string | null {
  if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return null;
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (isMac && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = e.code;
  if (/^Key[A-Z]$/.test(k)) k = k.slice(3);
  else if (/^Digit\d$/.test(k)) k = k.slice(5);
  else if (/^F\d{1,2}$/.test(k)) k = e.code;
  else if (k.startsWith("Arrow")) k = k.slice(5);
  else if (k.startsWith("Numpad")) k = k;
  else k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(k);
  return parts.join("+");
}
/** Ctrl, ⌘, Alt or a function key, as Word asks. */
const assignable = (chord: string) => /(^|\+)(Mod|Ctrl|Alt)\+/.test(chord) || /(^|\+)F\d{1,2}$/.test(chord);

const CustomizeKeyboard: DialogComponent = ({ editor, close }) => {
  const cats = useMemo(() => categories(editor), [editor]);
  const [category, setCategory] = useState(cats[0] ?? "");
  const [search, setSearch] = useState("");
  const [command, setCommand] = useState<string | null>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pressed, setPressed] = useState<string | null>(null);
  const [holder, setHolder] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const commands = useMemo(() => {
    const q = search.trim().toLowerCase();
    return editor.commandList
      .filter((c) => (q ? c.label.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) : c.location.split(" › ")[0] === category))
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  }, [editor, category, search]);
  const current = command && commands.some((c) => c.id === command) ? command : commands[0]?.id ?? null;
  const info = current ? editor.info(current) : undefined;

  useEffect(() => {
    if (!current) return setKeys([]);
    let live = true;
    engine(editor, "tools.customizeKeyboard", { command: current }).then(
      (v) => live && (setKeys(arr<string>(obj(v).keys)), setSelectedKey(null)),
      (e) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [editor, current, tick]);

  useEffect(() => {
    if (!pressed) return setHolder(null);
    let live = true;
    engine(editor, "tools.customizeKeyboard", { key: pressed }).then(
      (v) => live && setHolder(typeof obj(v).assignedTo === "string" ? str(obj(v).assignedTo) : null),
      () => live && setHolder(null),
    );
    return () => {
      live = false;
    };
  }, [editor, pressed, tick]);

  const change = async (params: unknown) => {
    try {
      setError(null);
      await engine(editor, "tools.customizeKeyboard", params);
      setTick((t) => t + 1);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  const pressedOk = !!pressed && assignable(pressed);
  const holderLabel = holder ? editor.info(holder)?.label ?? holder : null;

  return (
    <Sheet
      title="Customize Keyboard"
      size="xl"
      onCancel={close}
      cancelLabel="Close"
      error={error ?? (pressed && !pressedOk ? "Use a key combination with Ctrl, Alt or a function key." : null)}
      start={
        <Btn onClick={() => change({ reset: true })} title="Put every built-in shortcut back and remove your own">
          Reset All…
        </Btn>
      }
    >
      <div className="kdxb-inline" style={{ margin: "8px 0" }}>
        <TextField value={search} onChange={setSearch} placeholder="Search commands" type="search" style={{ maxWidth: 260 }} />
      </div>
      <div className="kdxb-split" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.6fr)" }}>
        <Section title="Categories">
          <ListBox items={cats.map((c) => ({ key: c, label: c }))} value={search.trim() ? null : category} onChange={(c) => (setSearch(""), setCategory(c), setCommand(null))} height={260} label="Categories" />
        </Section>
        <Section title="Commands">
          <ListBox items={commands.map((c) => ({ key: c.id, label: c.label, detail: c.shortcut ? prettyKey(c.shortcut) : undefined }))} value={current} onChange={setCommand} height={260} label="Commands" empty="No matching commands" />
        </Section>
      </div>
      {info && (
        <p className="kdxb-note">
          {info.location || "Not on the ribbon"} · <code>{info.id}</code>
        </p>
      )}
      <div className="kdxb-split">
        <Section title="Current keys">
          <ListBox items={keys.map((k) => ({ key: k, label: prettyKey(k) }))} value={selectedKey} onChange={setSelectedKey} height={96} label="Current shortcuts" empty="None" />
          <Row>
            <Btn size="small" disabled={!current || !selectedKey} onClick={() => current && selectedKey && change({ remove: { command: current, key: selectedKey } })}>
              Remove
            </Btn>
          </Row>
        </Section>
        <Section title="Press new shortcut key">
          <Row>
            <input
              className="kdxb-input"
              data-wide
              data-enter
              readOnly
              aria-label="Press new shortcut key"
              placeholder="Type a shortcut"
              value={pressed ? prettyKey(pressed) : ""}
              onKeyDown={(e) => {
                if (e.key === "Tab") return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape" && !pressed) return close();
                if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey) return setPressed(null);
                const c = chordOf(e);
                if (c) setPressed(c);
              }}
            />
          </Row>
          <Row label="Currently assigned to">
            <span className={holderLabel ? undefined : "kdxb-faint"}>{pressed ? holderLabel ?? "[unassigned]" : "—"}</span>
          </Row>
          <Row>
            <Btn
              size="small"
              variant="primary"
              disabled={!current || !pressedOk || holder === current}
              onClick={async () => {
                if (current && pressed && (await change({ assign: { command: current, key: pressed } }))) setPressed(null);
              }}
            >
              Assign
            </Btn>
          </Row>
        </Section>
      </div>
    </Sheet>
  );
};

dialog("customizeKeyboard", CustomizeKeyboard);
