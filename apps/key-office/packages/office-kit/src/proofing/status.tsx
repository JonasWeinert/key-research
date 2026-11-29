// The status bar's proofing and language items, the same in both editors (in Key they sit in the
// window's bottom bar): the proofing item shows whether the document (or the slide) has issues
// and opens the Spelling & Grammar pane; the language item shows the selection's proofing
// language and opens the Language dialog. Each editor says where its numbers come from.
import { StatusItem } from "../ribbon/status";
import { runCommand } from "../ribbon/util";
import type { EditorController } from "../state/editor";
import { languageLabel } from "./languages";

export interface ProofingStatusState {
  /** Check Spelling as You Type. */
  on: boolean;
  /** Issues marked now (null: not counted yet). */
  issues: number | null;
  /** Paragraphs are still being checked. */
  pending?: boolean;
  /** What the count covers: Word's whole document, PowerPoint's current slide. */
  scope: "document" | "slide";
}

const where = (scope: ProofingStatusState["scope"]) => (scope === "slide" ? "on this slide" : "in this document");

/** The proofing item's icon, label and tip. */
export function proofingStatus(s: ProofingStatusState): { icon: "proofingIssues" | "proofingOk"; label?: string; tip: string } {
  if (!s.on) return { icon: "proofingOk", tip: "Check Spelling as You Type is off. Click to check spelling and grammar." };
  const n = s.issues ?? 0;
  if (n) return { icon: "proofingIssues", tip: `${n} proofing ${n === 1 ? "issue" : "issues"} ${where(s.scope)}. Click to check spelling and grammar.` };
  if (s.issues === null || s.pending) return { icon: "proofingOk", label: "Checking…", tip: "Checking spelling and grammar…" };
  return { icon: "proofingOk", tip: `No proofing errors ${where(s.scope)}` };
}

export function ProofingStatus({ editor, state }: { editor: EditorController; state: ProofingStatusState }) {
  return <StatusItem {...proofingStatus(state)} onClick={() => void runCommand(editor, "review.spelling")} />;
}

export function LanguageStatus({ editor, lang }: { editor: EditorController; lang: string | null | undefined }) {
  return <StatusItem label={languageLabel(lang)} tip="Set the proofing language" onClick={() => void runCommand(editor, "ui.dialog", { name: "language" })} />;
}
