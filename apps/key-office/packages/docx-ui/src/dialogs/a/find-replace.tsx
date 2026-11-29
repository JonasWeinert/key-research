// Find and Replace (`find`, `replace`, `goto`: one sheet, three tabs; egui find_replace.rs + find.rs),
// the office kit's body bound to Word. Find: Find Next (`edit.findNext`), Reading Highlight
// (`edit.advancedFind {highlight}`); Replace: Replace (`edit.replace`, Word's: replaces the match when
// it is selected, then selects the next) and Replace All (`edit.replaceAll`); More ▸ the search
// options every call carries. Go To: a page (`+2`/`-1` move from the caret's page, empty steps one
// on), a bookmark or a paragraph (`edit.goto`).
import { registerFindReplaceDialog, type FindQuery, type FindReplaceBinding } from "@key/office-kit/dialogs/shared/find-replace";
import { docxRegistry } from "../../state/editor";
import { arr, num, obj, query, str } from "../shared";
import "./styles.css";

/** Go To's page box as `edit.goto` params (egui find.rs `goto_page`): empty steps one page on, `+n`/`-n` move from
 * the current page, a number is that page; null for anything else. */
export function gotoPage(text: string): Record<string, number> | null {
  const t = text.trim().replace("−", "-");
  if (!t) return { pageBy: 1 };
  if (t.startsWith("+")) {
    const n = Number(t.slice(1));
    return Number.isInteger(n) && n >= 0 && t.length > 1 ? { pageBy: n } : null;
  }
  if (t.startsWith("-")) {
    const n = Number(t);
    return Number.isInteger(n) ? { pageBy: n } : null;
  }
  const n = Number(t);
  return /^\d+$/.test(t) && n >= 1 ? { page: n } : null;
}

const params = (q: FindQuery, extra: Record<string, unknown> = {}) => ({ text: q.text, with: q.with, ...q.options, ...extra });

export const docxFindBinding: FindReplaceBinding = {
  foldOptions: true,
  options: [
    { key: "matchCase", label: "Match case", short: "Match case" },
    { key: "matchPrefix", label: "Match prefix", short: "Match prefix", disabledBy: ["wildcards", "regex"] },
    { key: "wholeWord", label: "Find whole words only", short: "Whole words", disabledBy: ["wildcards", "regex"] },
    { key: "matchSuffix", label: "Match suffix", short: "Match suffix", disabledBy: ["wildcards", "regex"] },
    // Wildcards and regular expressions exclude each other.
    { key: "wildcards", label: "Use wildcards", short: "Use wildcards", excludes: ["regex"] },
    { key: "ignorePunct", label: "Ignore punctuation characters", short: "Ignore punctuation", disabledBy: ["wildcards", "regex"] },
    { key: "regex", label: "Use regular expressions", short: "Regular expressions", excludes: ["wildcards"] },
    { key: "ignoreSpace", label: "Ignore white-space characters", short: "Ignore white-space", disabledBy: ["wildcards", "regex"] },
  ],
  summaryOrder: ["matchCase", "wholeWord", "wildcards", "regex", "matchPrefix", "matchSuffix", "ignorePunct", "ignoreSpace"],
  async findNext({ editor }, q) {
    const r = obj(await editor.run("edit.findNext", params(q, { with: "" })));
    const count = num(r.count) ?? 0;
    if (!count) return "We couldn't find what you're looking for.";
    return `Match ${(num(r.index) ?? 0) + 1} of ${count}`;
  },
  async replace({ editor }, q) {
    const r = obj(await editor.run("edit.replace", params(q)));
    const remaining = num(r.remaining);
    if (num(r.replaced) && remaining === 0) return "All done. No more matches.";
    return remaining !== null && r.replaced ? `Replaced. ${remaining} remaining.` : "";
  },
  async replaceAll({ editor }, q) {
    const r = obj(await editor.run("edit.replaceAll", params(q)));
    return `All done. We made ${num(r.replaced) ?? 0} replacements.`;
  },
  async highlight({ editor }, q, on) {
    const r = obj(await editor.run("edit.advancedFind", params(q, { with: "", highlight: on })));
    return on ? `${num(r.count) ?? 0} items highlighted` : "";
  },
  goto: {
    kinds: [
      { id: "page", label: "Page", hint: "Type +2 or -1 to move from the page you are on.", stepper: true },
      {
        id: "bookmark",
        label: "Bookmark",
        hint: "",
        prompt: "Enter bookmark name",
        list: {
          empty: "This document has no bookmarks.",
          load: async (editor) =>
            arr(await query(editor, "bookmarks.list"))
              .map((b) => (typeof b === "string" ? { name: b, hidden: b.startsWith("_") } : { name: str(obj(b).name), hidden: obj(b).hidden === true || str(obj(b).name).startsWith("_") }))
              .filter((b) => b.name && !b.hidden)
              .map((b) => b.name),
        },
      },
      { id: "paragraph", label: "Paragraph", hint: "Type a paragraph number." },
    ],
    validate(kind, value) {
      if (kind === "page") return gotoPage(value) ? null : "Type a page number, or +2 / -1.";
      if (kind === "paragraph") {
        const n = Number(value.trim());
        return Number.isInteger(n) && n >= 1 ? null : "Type a paragraph number.";
      }
      return null;
    },
    async go(editor, kind, value) {
      if (kind === "page") await editor.run("edit.goto", gotoPage(value)!);
      else if (kind === "bookmark") await editor.run("edit.goto", { bookmark: value });
      else await editor.run("edit.goto", { paragraph: Number(value.trim()) });
    },
    async previous(editor) {
      await editor.run("edit.goto", { pageBy: -1 });
    },
  },
};

registerFindReplaceDialog(docxRegistry, "find", docxFindBinding, "find");
registerFindReplaceDialog(docxRegistry, "replace", docxFindBinding, "replace");
registerFindReplaceDialog(docxRegistry, "goto", docxFindBinding, "goto");
