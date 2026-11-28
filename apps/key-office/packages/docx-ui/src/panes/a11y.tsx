// Accessibility pane (the checker's findings, each a jump and maybe a fix) and Alt Text pane
// (the selected object's or table's alternative text) — egui a11y_pane.rs.
import { useEffect, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand, useEditorState } from "../state/editor";
import { engine, errorText, query } from "../dialogs/b/kit";
import { Notice, PaneButton, PaneSection, Placeholder, pane, read, useLive } from "./kit";

interface Issue {
  kind?: "error" | "warning" | "info" | string;
  issue: string;
  fix?: string;
  action?: { label: string; command: string; params?: unknown } | null;
  select?: { anchor: unknown; focus: unknown } | null;
  pos?: unknown;
}

async function goTo(editor: EditorController, issue: Issue) {
  try {
    if (issue.select && typeof issue.select === "object") await engine(editor, "select.range", issue.select);
    else if (issue.pos && typeof issue.pos === "object") await engine(editor, "caret.set", { pos: issue.pos });
  } catch {
    /* the place is gone */
  }
}

function Accessibility({ editor }: { editor: EditorController }) {
  const r = useLive(editor, () => read<{ ok: boolean; issues: Issue[] }>(editor, "file.accessibility"), [], 400);
  const issues = r.data?.issues ?? [];
  const counts = { error: issues.filter((i) => i.kind === "error").length, warning: issues.filter((i) => i.kind === "warning").length };
  if (r.error) return <Notice tone="bad">{r.error}</Notice>;
  if (!r.data) return null;
  if (!issues.length) return <Notice tone="good">No accessibility issues found.</Notice>;
  const order = ["error", "warning", "info"];
  const groups = order.map((k) => [k, issues.filter((i) => (i.kind ?? "info") === k || (k === "info" && !order.slice(0, 2).includes(i.kind ?? "")))] as const).filter(([, l]) => l.length);
  const titles: Record<string, string> = { error: "Errors", warning: "Warnings", info: "Tips" };
  return (
    <div>
      <p className="kdxp-placeholder" style={{ margin: "0 6px 6px" }}>
        {[counts.error && `${counts.error} error${counts.error === 1 ? "" : "s"}`, counts.warning && `${counts.warning} warning${counts.warning === 1 ? "" : "s"}`, issues.length - counts.error - counts.warning && `${issues.length - counts.error - counts.warning} tip${issues.length - counts.error - counts.warning === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
      </p>
      {groups.map(([k, list]) => (
        <PaneSection key={k} title={titles[k]} count={list.length}>
          {list.map((i, n) => (
            <div key={n}>
              <button type="button" className="kdxp-row" onClick={() => void goTo(editor, i)}>
                <span className="kdxp-sev" data-kind={i.kind} aria-hidden="true" />
                <span className="kdxp-grow" style={{ whiteSpace: "normal" }}>
                  {i.issue}
                  {i.fix && <span style={{ display: "block", color: "var(--kx-text-3)", fontSize: 11.5 }}>{i.fix}</span>}
                </span>
              </button>
              {i.action?.command && (
                <div className="kdxp-actions" style={{ margin: "0 0 6px 24px" }}>
                  <PaneButton
                    onClick={async () => {
                      await goTo(editor, i);
                      try {
                        await editor.run(i.action!.command, i.action!.params ?? {});
                      } catch (e) {
                        editor.host.notify?.(errorText(e), "error");
                      }
                      r.reload();
                    }}
                  >
                    {i.action.label}
                  </PaneButton>
                </div>
              )}
            </div>
          ))}
        </PaneSection>
      ))}
    </div>
  );
}

interface AltState {
  kind: "object" | "table" | null;
  text?: string;
  title?: string;
  decorative?: boolean;
}

function AltText({ editor }: { editor: EditorController }) {
  const selection = useEditorState((s) => s.selection);
  const [state, setState] = useState<AltState | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      try {
        // Host query: the selected object's or the caret's table's alternative text.
        const s = await query<AltState | null>(editor, "selection.altText");
        if (!live) return;
        const next = s ?? { kind: null };
        setState(next);
        setText(next.text ?? "");
        setTitle(next.title ?? "");
      } catch {
        if (!live) return;
        // Without the query: an object handle means an object is selected; its text is unknown.
        const kind = selection.handles?.some((h) => ["picture", "shape", "textBox", "chart", "equation"].includes(h.kind)) ? "object" : editor.state.commands["table.deleteTable"]?.enabled ? "table" : null;
        setState({ kind });
      }
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [editor, selection]);
  const set = async (id: string, params: unknown) => {
    try {
      setProblem(null);
      await engine(editor, id, params);
    } catch (e) {
      setProblem(errorText(e));
    }
  };
  if (!state) return null;
  if (state.kind === "object")
    return (
      <div>
        <p style={{ margin: "0 4px 10px", color: "var(--kx-text-2)" }}>Describe what this object shows, for people who can't see it.</p>
        <label className="kdxp-field">
          <span>Description</span>
          <textarea className="kdxp-text" rows={4} value={text} disabled={state.decorative} onChange={(e) => setText(e.target.value)} onBlur={() => text !== (state.text ?? "") && void set("object.altText", { text })} onKeyDown={(e) => e.stopPropagation()} />
        </label>
        <label className="kdxp-check">
          <input type="checkbox" checked={!!state.decorative} onChange={(e) => (setState({ ...state, decorative: e.target.checked }), void set("object.altText", { decorative: e.target.checked }))} />
          <span>Mark as decorative</span>
        </label>
        <p style={{ margin: "6px 4px", color: "var(--kx-text-3)", fontSize: 11.5 }}>Decorative objects only add visual interest: screen readers skip them.</p>
        {problem && <Notice tone="bad">{problem}</Notice>}
      </div>
    );
  if (state.kind === "table")
    return (
      <div>
        <p style={{ margin: "0 4px 10px", color: "var(--kx-text-2)" }}>Describe what this table shows, for people who can't see it.</p>
        <label className="kdxp-field">
          <span>Title</span>
          <input className="kdxp-text" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== (state.title ?? "") && void set("table.altText", { title })} onKeyDown={(e) => e.stopPropagation()} />
        </label>
        <label className="kdxp-field">
          <span>Description</span>
          <textarea className="kdxp-text" rows={5} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== (state.text ?? "") && void set("table.altText", { text })} onKeyDown={(e) => e.stopPropagation()} />
        </label>
        {problem && <Notice tone="bad">{problem}</Notice>}
      </div>
    );
  return <Placeholder>Select a picture, shape, chart or table to describe it.</Placeholder>;
}

pane({ id: "accessibility", title: "Accessibility", side: "right", width: 280, toggle: "view.accessibilityPane", component: Accessibility });
pane({ id: "altText", title: "Alt Text", side: "right", width: 260, toggle: "view.altTextPane", component: AltText });
// Check Accessibility shows its findings in the pane (egui commands.rs).
registerUiCommand("file.accessibility", async (editor, params) => {
  await engine(editor, "file.accessibility", params);
  await editor.run("view.accessibilityPane", { value: true });
});
