// Small pieces the database search screens share: a menu of choices and a copy button (the
// popover and counts are the shell's, in shell-kit.tsx).
import { useState } from "react";
import { Icon } from "./icons";
import { Popover } from "./shell-kit";
// Kept here too, so database search's callers are unchanged (they moved to shell-kit.tsx).
export { countText, downloadText, plural, Popover } from "./shell-kit";

/** A button that opens a menu of choices to tick (document types, languages). */
export function ChoiceMenu({ label, choices, value, onChange, summary }: { label: string; choices: [string, string][]; value: string[]; onChange: (next: string[]) => void; summary?: string }) {
  const [anchor, setAnchor] = useState<DOMRect>();
  return (
    <>
      <button type="button" className="kx-db-filter" aria-haspopup="dialog" aria-expanded={!!anchor} data-active={value.length > 0 || undefined} onClick={(e) => setAnchor(anchor ? undefined : e.currentTarget.getBoundingClientRect())}>
        <span>{value.length ? (summary ?? `${label}: ${value.length}`) : label}</span>
        <Icon name="chevronDown" size={10} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(undefined)} label={label} width={220}>
          {choices.map(([id, text]) => {
            const on = value.includes(id);
            return (
              <button key={id} type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(on ? value.filter((v) => v !== id) : [...value, id])}>
                <span className="kx-db-check">{on && <Icon name="check" size={11} />}</span>
                {text}
              </button>
            );
          })}
          {value.length > 0 && (
            <>
              <hr />
              <button type="button" onClick={() => onChange([])}>
                <span className="kx-db-check" />
                Any
              </button>
            </>
          )}
        </Popover>
      )}
    </>
  );
}

/** Copies text, saying so briefly on the button. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="kx-db-icon-button"
      title={done ? "Copied" : label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <Icon name={done ? "check" : "copy"} size={12} />
    </button>
  );
}
