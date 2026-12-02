// The proofing rows at the top of the slide's context menu (and the notes pane's, which opens the
// same menu with `hover: {kind: "proofing", mark}`): the office kit's rows, as the DOCX editor's
// context menu has them, for the marked word: its corrections (`proof.suggest`, "Checking…" until
// they come; a grammar rule's own fixes at once), Ignore All, Add to Dictionary and Spelling &
// Grammar…. A correction runs `proof.replace`.
import { useEffect, useMemo, useState } from "react";
import { proofMenuItems as kitProofMenuItems, type ProofActions, type Suggestions } from "@key/office-kit/proofing";
import type { MenuItem } from "@key/office-kit/ribbon/model";
import type { ContextMenuRequest, EditorController } from "@key/office-kit/state/editor";
import type { Caret, ProofMark } from "../engine/protocol";
import { contextMark } from "./marks";
import { proofHost, useProofing } from "./state";

const failed = (editor: EditorController) => (e: unknown) => editor.host.notify?.(e instanceof Error ? e.message : String(e), "error");

/** What the rows run on mark `mark`: the host's `proof.*` on its id. */
export function markActions(mark: ProofMark): ProofActions {
  const run = (editor: EditorController, command: "proof.replace" | "proof.ignore" | "proof.learn", args: Record<string, unknown>) =>
    void proofHost(editor, command, { id: mark.id, ...args } as never).then(() => editor.focus(), failed(editor));
  return {
    replace: (editor, text) => run(editor, "proof.replace", { text }),
    ignoreAll: (editor) => run(editor, "proof.ignore", {}),
    addToDictionary: (editor) => run(editor, "proof.learn", {}),
  };
}

/** The mark's rows as menu items (`suggestions` while `proof.suggest` answers). */
export function proofMenuItems(mark: ProofMark, suggestions: Suggestions): MenuItem[] {
  return kitProofMenuItems(mark, suggestions, markActions(mark));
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
