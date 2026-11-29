// Renaming a row of the sidebar tree in place, as in Finder: the name is selected (a file's
// without its extension), Return keeps it, Escape (or leaving an unchanged name) puts it back,
// and a name that can't be used says why under the field instead of being taken. `commit` may
// refuse too (a file that appeared meanwhile): its error shows the same way.
import { useEffect, useRef, useState } from "react";
import { renameRange } from "./tree-keys";

export default function RenameField({
  initial,
  isFile = false,
  label,
  check,
  commit,
  onDone,
}: {
  initial: string;
  isFile?: boolean;
  label: string;
  /** Why a name can't be used (empty, taken), or undefined. */
  check: (name: string) => string | undefined;
  /** Applies the new name; a thrown error keeps the field open with its message. */
  commit: (name: string) => Promise<void> | void;
  onDone: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string>();
  const finished = useRef(false);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    const [start, end] = renameRange(initial, isFile);
    el.setSelectionRange(start, end);
  }, [initial, isFile]);
  const finish = async (name: string | undefined, fromBlur = false) => {
    if (finished.current) return;
    const next = name?.trim();
    if (next === undefined || next === initial) {
      finished.current = true;
      return onDone();
    }
    const why = check(next);
    if (why) {
      // Leaving the field with a name that can't be used puts the old one back.
      if (fromBlur) {
        finished.current = true;
        return onDone();
      }
      return setProblem(why);
    }
    finished.current = true;
    try {
      await commit(next);
      onDone();
    } catch (e) {
      finished.current = false;
      setProblem(String(e instanceof Error ? e.message : e).replace(/^Error: /, ""));
      input.current?.focus();
    }
  };
  return (
    <span className="kx-rename">
      <input
        ref={input}
        className="kx-tree-input"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? "kx-rename-problem" : undefined}
        defaultValue={initial}
        spellCheck={false}
        onChange={(e) => setProblem(problem ? check(e.target.value) : undefined)}
        onBlur={(e) => void finish(e.target.value, true)}
        onKeyDown={(e) => {
          // The tree's own keys stay out of the field.
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void finish(e.currentTarget.value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            void finish(undefined);
          }
        }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onCopy={(e) => e.stopPropagation()}
        onPaste={(e) => e.stopPropagation()}
      />
      {problem && (
        <span id="kx-rename-problem" className="kx-rename-problem" role="alert">
          {problem}
        </span>
      )}
    </span>
  );
}
