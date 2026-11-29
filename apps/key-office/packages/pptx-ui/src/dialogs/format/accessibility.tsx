// Accessibility Checker (Review › Check Accessibility): what makes the presentation hard to use
// for people with disabilities (`review.accessibility`: missing slide titles, missing alt text,
// hard-to-read text). Choosing an issue shows it on its slide; Add Alt Text… opens Alt Text for it.
import { useCallback, useEffect, useState } from "react";
import { openChild } from "@key/office-kit/dialogs/child";
import { errorText, query } from "@key/office-kit/dialogs/engine";
import { ListBox } from "@key/office-kit/dialogs/fields";
import { Button, Note, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { deckOf } from "./common";
import { num, obj, str } from "./params";
import "./format.css";

export interface AccessibilityIssue {
  slide: number;
  shape?: number;
  name?: string;
  issue: string;
}

export function parseAccessibility(v: unknown): AccessibilityIssue[] {
  return (Array.isArray(v) ? v : []).map((x) => {
    const o = obj(x);
    return { slide: num(o.slide) ?? 0, shape: num(o.shape), name: str(o.name), issue: str(o.issue) ?? "Issue" };
  });
}

/** How PowerPoint ranks an issue: errors (no alt text, no title) before warnings. */
export const severity = (i: AccessibilityIssue) => (/alternative text|title/i.test(i.issue) ? "Error" : "Warning");

const needsAltOf = (i: AccessibilityIssue) => i.shape !== undefined && /alternative text/i.test(i.issue);

/** Shows an issue: its slide, and its shape selected. */
async function reveal(editor: EditorController, i: AccessibilityIssue) {
  const d = deckOf(editor);
  if (d.deck.current !== i.slide) await d.goTo(i.slide);
  if (i.shape !== undefined) await editor.run("edit.select", { ids: [i.shape] }).catch(() => undefined);
}

const AccessibilityDialog: DialogComponent = ({ editor, close }) => {
  const [list, setList] = useState<AccessibilityIssue[] | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      query(editor, "review.accessibility", {})
        .then((v) => {
          const issues = parseAccessibility(v).sort((a, b) => (severity(a) === severity(b) ? a.slide - b.slide : severity(a) === "Error" ? -1 : 1));
          setList(issues);
          setAt((i) => (i !== null && i < issues.length ? i : issues.length ? 0 : null));
        })
        .catch((e) => setError(errorText(e))),
    [editor],
  );
  useEffect(() => void load(), [load]);

  const issue = list && at !== null ? list[at] : null;
  const pick = (i: number) => {
    setAt(i);
    if (list?.[i]) void reveal(editor, list[i]);
  };
  const needsAlt = !!issue && needsAltOf(issue);
  const addAlt = async () => {
    if (!issue || issue.shape === undefined) return;
    await reveal(editor, issue);
    await openChild(editor, "altText", { ids: [issue.shape] });
    await load();
  };

  return (
    <Sheet
      title="Accessibility"
      subtitle="Things that make this presentation hard to read for people with disabilities."
      width={500}
      close={close}
      name="accessibility"
      noCancel
      okLabel="Close"
      onOk={close}
      error={error}
      footerStart={<Button variant="ghost" onClick={() => void load()}>Check Again</Button>}
      footerEnd={needsAlt ? <Button onClick={() => void addAlt()}>Add Alt Text…</Button> : undefined}
    >
      {list === null && !error && <p className="kpx-fmt-status">Checking the presentation…</p>}
      {list?.length === 0 && <p className="kpx-fmt-status">No accessibility issues found. People with disabilities should not have difficulty reading this presentation.</p>}
      {!!list?.length && (
        <ListBox
          label="Issues"
          height={260}
          items={list.map((i, k) => ({ value: k, label: `${i.issue}${i.name ? ` — ${i.name}` : ""}`, detail: `${severity(i)} · Slide ${i.slide + 1}` }))}
          value={at}
          onChange={pick}
          onActivate={(k) => list[k] && needsAltOf(list[k]) && void addAlt()}
        />
      )}
      {issue && <Note>{advice(issue)}</Note>}
    </Sheet>
  );
};

/** Why it matters and how to fix it, as PowerPoint's checker explains. */
export function advice(i: AccessibilityIssue): string {
  if (/alternative text/i.test(i.issue)) return "Screen readers read alt text aloud. Describe the object, or mark it as decorative.";
  if (/title/i.test(i.issue)) return "Slide titles help people navigate and choose a slide. Give the slide a title, or move one into its title placeholder.";
  if (/contrast/i.test(i.issue)) return "Text that is too close to its background colour is hard to read. Use a darker or lighter colour for the text or the background.";
  return "Select the object to fix it on its slide.";
}

registerDialog("accessibility", AccessibilityDialog);
