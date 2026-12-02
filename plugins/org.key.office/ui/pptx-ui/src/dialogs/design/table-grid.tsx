// Insert › Table: PowerPoint's grid in the Table menu (hover to size the table, click to insert it).
// Kept apart from the dialogs so the ribbon's tab files can use it without registering them.
import { useState } from "react";
import { runCommand } from "@key/office-kit/ribbon/util";
import { useEditor } from "@key/office-kit/state/editor";

/** PowerPoint's table grid (10 × 8) for the Table menu. */
export function TableGrid({ close }: { close: () => void }) {
  const editor = useEditor();
  const [at, setAt] = useState<[number, number]>([0, 0]);
  const rows = 8;
  const cols = 10;
  return (
    <div className="kr-table-grid" onMouseLeave={() => setAt([0, 0])}>
      <div className="kr-menu-heading">{at[0] ? `${at[1]}x${at[0]} Table` : "Insert Table"}</div>
      <div className="kr-table-grid-cells" style={{ gridTemplateColumns: `repeat(${cols}, 16px)` }}>
        {Array.from({ length: rows * cols }, (_, i) => {
          const r = Math.floor(i / cols) + 1;
          const c = (i % cols) + 1;
          return (
            <button
              key={i}
              type="button"
              aria-label={`${c} by ${r} table`}
              className={r <= at[0] && c <= at[1] ? "is-on" : undefined}
              onMouseEnter={() => setAt([r, c])}
              onFocus={() => setAt([r, c])}
              onClick={() => {
                close();
                void runCommand(editor, "insert.table", { rows: r, cols: c });
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
