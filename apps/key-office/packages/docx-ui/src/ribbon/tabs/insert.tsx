// Insert: Pages, Tables, Illustrations, Links, Comments, Header & Footer, Text, Symbols
// (crates/ui-egui/src/ribbon/insert.rs).
import { useState } from "react";
import { useEditor } from "../../state/editor";
import { big, dialog, dialogFor, heading, item, menu, sep, small, split, stack, sub, type MenuItem, type TabDef } from "@key/office-kit/ribbon/model";
import { MenuRows } from "@key/office-kit/ribbon/Menu";
import { ask, runCommand } from "@key/office-kit/ribbon/util";

/** Word's table grid: hover to size the table, click to insert it. */
function TableGrid({ close }: { close: () => void }) {
  const editor = useEditor();
  const [at, setAt] = useState<[number, number]>([0, 0]);
  const rows = 8;
  const cols = 10;
  return (
    <div className="kr-table-grid" onMouseLeave={() => setAt([0, 0])}>
      <div className="kr-menu-heading">{at[0] ? `${at[1]}×${at[0]} Table` : "Insert Table"}</div>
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

const SYMBOLS = ["€", "£", "¥", "©", "®", "™", "±", "≠", "≤", "≥", "÷", "×", "∞", "µ", "α", "β", "π", "Ω", "∑", "√", "°", "§", "¶", "†", "‡", "…", "—", "–", "«", "»", "←", "→", "↑", "↓", "✓", "★"];

function SymbolGrid({ close }: { close: () => void }) {
  const editor = useEditor();
  return (
    <div className="kr-symbol-grid">
      {SYMBOLS.map((ch) => (
        <button
          key={ch}
          type="button"
          data-row
          className="kr-symbol"
          title={`U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`}
          onClick={() => {
            close();
            void runCommand(editor, "insert.symbol", { char: ch });
          }}
        >
          {ch}
        </button>
      ))}
    </div>
  );
}

/** A menu row with a name field that saves the selection as a building block. */
function saveAs(cmd: string, label: string): MenuItem {
  return {
    kind: "component",
    component: function Save({ close }: { close: () => void }) {
      const editor = useEditor();
      const [name, setName] = useState("");
      const save = () => {
        if (!name.trim()) return;
        close();
        void runCommand(editor, cmd, { save: name.trim(), in: "document" });
      };
      return (
        <div className="kr-menu-field">
          <span className="kr-menu-field-label">{label}</span>
          <span className="kr-menu-field-row">
            <input value={name} placeholder="Name" aria-label={`${label}: name`} onChange={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
            <button type="button" className="kr-menu-field-go" disabled={!name.trim()} onClick={save}>Save</button>
          </span>
        </div>
      );
    },
  };
}

/** Rows loaded when the menu opens (saved Quick Parts or AutoText entries). */
function loaded(cmd: string, heading?: string): MenuItem {
  return {
    kind: "component",
    component: function Saved({ close }: { close: () => void }) {
      return (
        <MenuRows
          close={close}
          spec={async (_s, editor) => {
            const r = await ask<{ parts?: string[] }>(editor, cmd, {}, {});
            const names = r.parts ?? [];
            return names.length ? [...(heading ? [{ kind: "heading", label: heading } as MenuItem] : []), ...names.map((n) => item(cmd, n, { insert: n }))] : [];
          }}
        />
      );
    },
  };
}

const quickPartsMenu: MenuItem[] = [
  loaded("insert.quickParts", "Quick Parts"),
  sub("AutoText", [loaded("insert.autoText"), sep, saveAs("insert.autoText", "Save Selection to AutoText Gallery")]),
  sub("Document Property", ["Title", "Author", "Subject", "Keywords", "Comments", "Category"].map((p) => item("insert.docProperty", p, { name: p }))),
  dialogFor("insert.field", "field", "Field…", {}, { icon: "field" }),
  sub("Field Codes", [
    item("references.updateFields", "Update Fields", {}),
    item("fields.toggleCode", "Toggle Field Codes"),
    dialogFor("fields.setCode", "field", "Edit Field Code…"),
    item("fields.next", "Next Field"),
    item("fields.previous", "Previous Field"),
    sep,
    item("fields.lock", "Lock Fields"),
    item("fields.unlock", "Unlock Fields"),
    item("fields.unlink", "Unlink Fields"),
  ]),
  sep,
  item("insert.dateField", "Insert Date Field"),
  item("insert.timeField", "Insert Time Field"),
  item("insert.pageField", "Insert Page Field"),
  sep,
  saveAs("insert.quickParts", "Save Selection to Quick Part Gallery"),
];

const dropCapItems: MenuItem[] = [
  item("insert.dropCap", "None", { position: "none" }, { preview: true }),
  item("insert.dropCap", "Dropped", { position: "dropped" }, { preview: true }),
  item("insert.dropCap", "In Margin", { position: "margin" }, { preview: true }),
  sep,
  dialog("dropCap", "Drop Cap Options…"),
];

const headerMenu: MenuItem[] = [
  heading("Built-In"),
  item("insert.header", "Blank", { preset: "blank" }),
  item("insert.header", "Blank (Three Columns)", { preset: "blankThree" }),
  item("insert.header", "Title", { preset: "title" }),
  sep,
  item("insert.editHeader", "Edit Header"),
  item("insert.removeHeader", "Remove Header"),
];
const footerMenu: MenuItem[] = [
  heading("Built-In"),
  item("insert.footer", "Blank", { preset: "blank" }),
  item("insert.footer", "Blank (Three Columns)", { preset: "blankThree" }),
  item("insert.footer", "Page Number", { preset: "pageNumber" }),
  sep,
  item("insert.editFooter", "Edit Footer"),
  item("insert.removeFooter", "Remove Footer"),
];
const pos = (position: string, label: string): MenuItem =>
  sub(label, (["left", "center", "right"] as const).map((align) => item("insert.pageNumber", `Plain Number ${align === "left" ? 1 : align === "center" ? 2 : 3} (${align})`, { position, align })).concat(
    position !== "current" ? [item("insert.pageNumber", "Page X of Y", { position, align: "right", format: "x of y" })] : [],
  ));
export const pageNumberMenu: MenuItem[] = [
  pos("top", "Top of Page"),
  pos("bottom", "Bottom of Page"),
  pos("current", "Current Position"),
  sep,
  dialogFor("layout.pageNumberFormat", "pageNumbers", "Format Page Numbers…"),
];

const shapesMenu: MenuItem[] = [
  { kind: "gallery", gallery: "shapes" },
  sep,
  item("insert.canvas", "New Drawing Canvas", undefined, { icon: "canvas" }),
];

export const insert: TabDef = {
  name: "Insert",
  keytip: "N",
  groups: [
    {
      id: "pages", title: "Pages", icon: "coverPage",
      controls: [
        stack(
          menu("Cover Page", [heading("Built-In"), item("insert.coverPage", "Studio Cover", {})], { size: "small", icon: "coverPage", cmd: "insert.coverPage", keytip: "V" }),
          small("insert.blankPage", { label: "Blank Page", keytip: "NP" }),
          small("insert.pageBreak", { label: "Page Break", keytip: "B" }),
        ),
      ],
    },
    {
      id: "tables", title: "Tables", icon: "table", priority: 3,
      controls: [
        menu("Table", [
          { kind: "component", component: TableGrid },
          sep,
          dialog("insertTable", "Insert Table…", {}, { icon: "insertTable" }),
          item("table.draw", "Draw Table", undefined, { icon: "drawTable" }),
          item("table.fromText", "Convert Text to Table…", undefined, { icon: "textToTable" }),
          item("insert.spreadsheet", "Spreadsheet Table", undefined, { icon: "spreadsheet" }),
          sub("Quick Tables", [item("table.quick", "Calendar", { kind: "calendar" }), item("table.quick", "Tabular List", { kind: "tabular" }), item("table.quick", "Matrix", { kind: "matrix" })]),
        ], { size: "large", icon: "table", cmd: "insert.table", keytip: "T" }),
      ],
    },
    {
      id: "illustrations", title: "Illustrations", icon: "picture", priority: 2,
      controls: [
        big("insert.picture", { label: "Pictures", keytip: "P" }),
        stack(
          menu("Shapes", shapesMenu, { size: "small", icon: "shapes", cmd: "insert.shape", keytip: "SH", wide: true }),
          small("insert.icon", { label: "Icons", keytip: "IC" }),
          small("insert.smartArt", { label: "SmartArt", keytip: "M" }),
        ),
        stack(
          small("insert.chart", { label: "Chart", keytip: "C" }),
          small("insert.canvas", { label: "Drawing Canvas", keytip: "DC" }),
        ),
      ],
    },
    {
      id: "links", title: "Links", icon: "link",
      controls: [
        stack(
          split("insert.link", [dialogFor("insert.link", "link", "Insert Link…", {}, { icon: "link" }), item("insert.removeLink", "Remove Link", undefined, { icon: "removeLink" }), dialogFor("insert.deleteBookmark", "bookmark", "Bookmarks…")], { size: "small", label: "Link", cmd: "ui.dialog", params: { name: "link" }, icon: "link", keytip: "I" }),
          small("insert.bookmark", { label: "Bookmark", cmd: "ui.dialog", params: { name: "bookmark" }, icon: "bookmark", keytip: "K" }),
          small("insert.crossReference", { label: "Cross-reference", keytip: "RF" }),
        ),
      ],
    },
    {
      id: "comments", title: "Comments", icon: "comment",
      controls: [big("review.newComment", { label: "Comment", keytip: "L" })],
    },
    {
      id: "headerFooter", title: "Header & Footer", icon: "header", priority: 1,
      controls: [
        stack(
          menu("Header", headerMenu, { size: "small", icon: "header", cmd: "insert.header", keytip: "H" }),
          menu("Footer", footerMenu, { size: "small", icon: "footer", cmd: "insert.footer", keytip: "O" }),
          menu("Page Number", pageNumberMenu, { size: "small", icon: "pageNumber", cmd: "insert.pageNumber", keytip: "NU" }),
        ),
      ],
    },
    {
      id: "text", title: "Text", icon: "textBox", priority: 1,
      controls: [
        menu("Text\nBox", [
          item("insert.textBox", "Simple Text Box", {}),
          item("insert.textBox", "Sidebar", { width: 160, height: 400 }),
          item("insert.textBox", "Quote", { width: 360, height: 72, text: "“Type a quote here.”" }),
        ], { size: "large", icon: "textBox", cmd: "insert.textBox", keytip: "X" }),
        stack(
          menu("Quick Parts", quickPartsMenu, { size: "small", icon: "quickParts", cmd: "insert.quickParts", keytip: "Q" }),
          menu("Decorative Text", [{ kind: "gallery", gallery: "wordArt" }], { size: "small", icon: "wordArt", cmd: "insert.wordArt", keytip: "W" }),
          menu("Drop Cap", dropCapItems, { size: "small", icon: "dropCap", cmd: "insert.dropCap", keytip: "RC" }),
        ),
        stack(
          small("insert.signatureLine", { label: "Signature Line", keytip: "G" }),
          small("insert.dateTime", { label: "Date & Time", cmd: "ui.dialog", params: { name: "dateTime" }, icon: "dateTime", keytip: "D" }),
          menu("Object", [item("insert.object", "Object…", undefined, { icon: "object" }), item("insert.textFromFile", "Text from File…")], { size: "small", icon: "object", cmd: "insert.object", keytip: "J" }),
        ),
      ],
    },
    {
      id: "symbols", title: "Symbols", icon: "symbol",
      controls: [
        split("insert.equation", [{ kind: "gallery", gallery: "equations" }, sep, item("insert.equation", "Insert New Equation", {}, { icon: "equation" })], { size: "large", label: "Equation", params: {}, keytip: "E" }),
        menu("Symbol", [{ kind: "component", component: SymbolGrid }, sep, sub("Special Characters", [
          item("text.emDash", "Em Dash"), item("text.nbsp", "Nonbreaking Space"), item("text.nbHyphen", "Nonbreaking Hyphen"), item("text.optionalHyphen", "Optional Hyphen"),
          item("text.ellipsis", "Ellipsis"), item("text.copyright", "Copyright"), item("text.registered", "Registered"), item("text.trademark", "Trademark"),
        ]), dialogFor("insert.symbol", "symbol", "More Symbols…")], { size: "large", icon: "symbol", cmd: "insert.symbol", keytip: "U" }),
      ],
    },
  ],
};
