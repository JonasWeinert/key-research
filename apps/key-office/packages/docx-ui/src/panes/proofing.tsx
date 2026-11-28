// Proofing pane (egui proofing_pane.rs: Review › Spelling & Grammar walks the issues one by one)
// and Thesaurus pane (Review › Thesaurus: synonyms of the word at the caret).
import { useEffect, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand, useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, IconButton, Notice, PaneButton, PaneSection, Placeholder, pane, read } from "./kit";

interface Issue {
  start?: unknown;
  end?: unknown;
  text?: string;
  kind?: "spelling" | "grammar";
  message?: string;
  suggestions?: string[];
  lang?: string;
  done?: boolean;
  before?: string;
  after?: string;
}

// The issue Spelling & Grammar found last; the pane walks on from it.
let current: Issue | null = null;
const listeners = new Set<() => void>();
function setCurrent(issue: Issue | null) {
  current = issue;
  for (const l of listeners) l();
}

for (const id of ["review.spelling", "review.editor"]) {
  registerUiCommand(id, async (editor, params) => {
    try {
      setCurrent(await engine<Issue>(editor, id, params));
      editor.togglePane("proofing", true);
    } catch (e) {
      editor.host.notify?.(errorText(e), "error");
    }
  });
}

function Proofing({ editor }: { editor: EditorController }) {
  const [issue, setIssue] = useState<Issue | null>(current);
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const selection = useEditorState((s) => s.selection);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const l = () => {
      setIssue(current);
      setMessage("");
      setManual(false);
      setStale(false);
      setReplacement(current?.suggestions?.[0] ?? "");
    };
    listeners.add(l);
    l();
    return () => void listeners.delete(l);
  }, []);
  // The selection moving off the flagged word makes the issue stale (egui `current`).
  useEffect(() => {
    if (!issue || issue.done) return;
    let live = true;
    read<Issue | null>(editor, "review.suggestions", {})
      .then((now) => live && setStale(!now || now.text !== issue.text || JSON.stringify(now.start) !== JSON.stringify(issue.start)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [editor, issue, selection]);

  const next = async (wrap: boolean) => {
    try {
      setCurrent(await engine<Issue>(editor, "review.spelling", { wrap }));
    } catch (e) {
      setMessage(errorText(e));
    }
  };
  const act = async (command: string | null, params: unknown = {}) => {
    if (stale) {
      setMessage("The document or selection changed. Check again to continue.");
      return;
    }
    if (command) {
      try {
        await engine(editor, command, params);
      } catch (e) {
        setMessage(errorText(e));
        return;
      }
    }
    await next(false);
  };

  if (!issue) return <Placeholder>Run Spelling & Grammar from the Review tab to check this document.</Placeholder>;
  if (issue.done)
    return (
      <div>
        <Notice tone="good">The spelling and grammar check is complete.</Notice>
        <PaneButton onClick={() => void next(true)}>Check Again</PaneButton>
      </div>
    );
  const spelling = issue.kind === "spelling";
  const suggestions = issue.suggestions ?? [];
  const flagged = issue.text ?? "";
  return (
    <div>
      <PaneSection title={spelling ? "Spelling" : "Grammar"} aside={issue.lang ? <span className="kdxp-badge" title="Proofing language">{issue.lang}</span> : undefined}>
        <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>{spelling ? "Not in Dictionary" : issue.message}</p>
        <div className="kdxp-card" style={{ display: "flex", alignItems: "flex-start", gap: 6, fontFamily: "var(--kx-font-serif)", fontSize: 13 }}>
          <span style={{ flex: 1 }}>
            {issue.before}
            <span className="kdxp-flag" data-kind={issue.kind}>
              {flagged}
            </span>
            {issue.after}
          </span>
          <IconButton label="Read Aloud" onClick={() => (stale ? setMessage("The document or selection changed. Check again to continue.") : void editor.run("review.readAloud", {}))}>
            <Glyph name="play" />
          </IconButton>
        </div>
      </PaneSection>
      <PaneSection title="Suggestions">
        {suggestions.length === 0 ? (
          <p style={{ margin: "0 4px", color: "var(--kx-text-3)", fontStyle: "italic" }}>(no suggestions)</p>
        ) : (
          <div role="list">
            {suggestions.map((s) => (
              <div key={s} style={{ position: "relative" }}>
                <button
                  type="button"
                  className="kdxp-row"
                  onClick={() => {
                    setReplacement(s);
                    void act("review.applySuggestion", { text: s });
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu(menu === s ? null : s);
                  }}
                >
                  <span className="kdxp-grow" style={{ fontWeight: 600 }}>
                    {s}
                  </span>
                </button>
                {menu === s && (
                  <div className="kdxp-card" role="menu" style={{ position: "absolute", right: 4, top: 26, zIndex: 3, padding: 4, boxShadow: "var(--kx-shadow-pop)" }} onMouseLeave={() => setMenu(null)}>
                    <button type="button" role="menuitem" className="kdxp-row" onClick={() => (setMenu(null), setReplacement(s), setManual(true))}>
                      Change…
                    </button>
                    {spelling && (
                      <button
                        type="button"
                        role="menuitem"
                        className="kdxp-row"
                        onClick={async () => {
                          setMenu(null);
                          if (stale) return setMessage("The document or selection changed. Check again to continue.");
                          await engine(editor, "tools.autocorrect", { add: { from: flagged, to: s } }).catch((e) => setMessage(errorText(e)));
                        }}
                      >
                        Add to AutoCorrect
                      </button>
                    )}
                    <button type="button" role="menuitem" className="kdxp-row" onClick={() => (setMenu(null), editor.openDialog("autoCorrect"))}>
                      AutoCorrect Options…
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </PaneSection>
      <div className="kdxp-actions">
        <PaneButton onClick={() => void act(null)}>Ignore Once</PaneButton>
        {spelling && <PaneButton onClick={() => void act("review.ignoreAll")}>Ignore All</PaneButton>}
        {spelling && <PaneButton onClick={() => void act("review.addToDictionary")}>Add to Dictionary</PaneButton>}
        {!suggestions.length && <PaneButton onClick={() => setManual(true)}>Change…</PaneButton>}
      </div>
      {manual && (
        <form
          style={{ marginTop: 10 }}
          onSubmit={(e) => {
            e.preventDefault();
            void act("review.applySuggestion", { text: replacement });
          }}
        >
          <label className="kdxp-field">
            <span>Change to</span>
            <input className="kdxp-text" autoFocus maxLength={1024} value={replacement} onChange={(e) => setReplacement(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </label>
          <PaneButton type="submit" variant="primary">
            Change
          </PaneButton>
        </form>
      )}
      {(message || stale) && (
        <div style={{ marginTop: 10 }}>
          <Notice tone={message ? "bad" : "warn"}>{message || "The document or selection changed. Check again to continue."}</Notice>
          <PaneButton onClick={() => void next(true)}>Check Again</PaneButton>
        </div>
      )}
    </div>
  );
}

function Thesaurus({ editor }: { editor: EditorController }) {
  const selection = useEditorState((s) => s.selection);
  const [data, setData] = useState<{ word: string; synonyms: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      read<{ word: string; synonyms: string[] }>(editor, "review.thesaurus", {}).then(
        (d) => live && (setData(d), setError(null)),
        (e) => live && setError(errorText(e)),
      );
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [editor, selection]);
  if (error) return <Placeholder>{error}</Placeholder>;
  if (!data) return null;
  if (!data.word) return <Placeholder>Put the caret in a word to see its synonyms.</Placeholder>;
  return (
    <PaneSection title={data.word} count={data.synonyms.length}>
      {data.synonyms.length === 0 && <Placeholder>No synonyms found.</Placeholder>}
      {data.synonyms.map((w) => (
        <button key={w} type="button" className="kdxp-row" title={`Replace “${data.word}” with “${w}”`} onClick={async () => {
            try {
              if (editor.state.selection.collapsed) await engine(editor, "select.word");
              await engine(editor, "text.insert", { text: w });
            } catch (e) {
              setError(errorText(e));
            }
          }}>
          <span className="kdxp-grow">{w}</span>
          <small>Insert</small>
        </button>
      ))}
    </PaneSection>
  );
}

pane({ id: "proofing", title: "Editor", side: "right", width: 320, component: Proofing });
pane({ id: "thesaurus", title: "Thesaurus", side: "right", width: 250, component: Thesaurus });
registerUiCommand("review.thesaurus", (editor) => editor.togglePane("thesaurus"));
