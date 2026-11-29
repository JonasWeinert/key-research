// The proofing rows at the top of the slide's context menu (and the notes pane's, which opens the
// same menu with `hover: {kind: "proofing", mark}`): the marked word's corrections (`proof.suggest`,
// "Checking…" until they come; a grammar rule's own fixes at once), Ignore All, Add to Dictionary
// and Spelling…. A correction runs `proof.replace`.
import { useEffect, useMemo, useState } from "react";
import { item, sep, type MenuItem } from "@key/office-kit/ribbon/model";
import type { ContextMenuRequest, EditorController } from "@key/office-kit/state/editor";
import type { Caret, ProofMark } from "../engine/protocol";
import { contextMark, proofRows, type Suggestions } from "./marks";
import { proofHost, useProofing } from "./state";

const failed = (editor: EditorController) => (e: unknown) => editor.host.notify?.(e instanceof Error ? e.message : String(e), "error");

/** The mark's rows as menu items (`suggestions` while `proof.suggest` answers). */
export function proofMenuItems(mark: ProofMark, suggestions: Suggestions): MenuItem[] {
  const rows = proofRows(mark, suggestions);
  const out: MenuItem[] = [{ kind: "heading", label: rows.heading }];
  if (rows.suggestions === "checking") out.push({ kind: "heading", label: "Checking…" });
  else if (!rows.suggestions.length) out.push({ kind: "heading", label: "(no suggestions)" });
  else
    for (const s of rows.suggestions)
      out.push({
        cmd: "proof.replace",
        label: s,
        action: (editor) => {
          void proofHost(editor, "proof.replace", { id: mark.id, text: s }).then(() => editor.focus(), failed(editor));
        },
      });
  if (rows.dictionary)
    out.push(
      { cmd: "proof.ignore", label: "Ignore All", action: (editor) => void proofHost(editor, "proof.ignore", { id: mark.id }).then(() => editor.focus(), failed(editor)) },
      { cmd: "proof.learn", label: "Add to Dictionary", action: (editor) => void proofHost(editor, "proof.learn", { id: mark.id }).then(() => editor.focus(), failed(editor)) },
    );
  out.push(item("ui.dialog", "Spelling…", { name: "spelling" }, { icon: "spelling", about: "review.spelling" }), sep);
  return out;
}

/** The proofing rows for the open context menu ([] when it isn't over a marked word). */
export function useProofMenu(editor: EditorController, request: ContextMenuRequest | null): MenuItem[] {
  const { proofing } = useProofing(editor);
  // The mark is taken when the menu opens (later marks don't move the menu's rows).
  const mark = useMemo(
    () => contextMark(request, proofing, editor.state.selection.caret as Caret | null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [request],
  );
  const [suggestions, setSuggestions] = useState<{ id: string; list: Suggestions } | null>(null);
  useEffect(() => {
    if (!mark || (mark.kind === "grammar" && mark.suggestions?.length)) return;
    let live = true;
    setSuggestions({ id: mark.id, list: "checking" });
    proofHost(editor, "proof.suggest", { id: mark.id }).then(
      (r) => live && setSuggestions({ id: mark.id, list: r.suggestions ?? [] }),
      () => live && setSuggestions({ id: mark.id, list: [] }),
    );
    return () => {
      live = false;
    };
  }, [editor, mark]);
  if (!mark) return [];
  return proofMenuItems(mark, suggestions?.id === mark.id ? suggestions.list : "checking");
}
