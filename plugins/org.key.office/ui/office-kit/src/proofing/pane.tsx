// Spelling & Grammar (Review › Proofing, F7, the status bar's proofing item, a context menu's
// Spelling & Grammar…): one pane for both editors that walks the document's (or presentation's)
// misspelt words and grammar issues one at a time, each shown selected where it is. Ignore Once,
// Ignore All, Add to Dictionary, Change and Change All; a suggestion's menu adds Add to
// AutoCorrect. Where the issues come from and what the buttons change is each editor's
// `SpellingSource` (docx-ui: the engine's `review.spelling` walk; pptx-ui: the host's
// `proof.list`); the pane only talks to it.
import { useEffect, useState, useSyncExternalStore } from "react";
import { errorText } from "../dialogs/form";
import { Glyph, IconButton, Notice, PaneButton, PaneSection, Placeholder, pane } from "../panes/kit";
import { useEditorState, type EditorController, type EditorRegistry } from "../state/editor";
import { languageName } from "./languages";

/** The pane's id in both editors. */
export const SPELLING_PANE = "proofing";
/** Its title: the Review tab's button says the same. */
export const SPELLING_TITLE = "Spelling & Grammar";

export interface SpellIssue {
  /** Tells this issue from the others (Ignore Once remembers it). */
  key: string;
  kind: "spelling" | "grammar";
  word: string;
  /** A grammar rule's message. */
  message?: string;
  /** The language it was checked in (BCP 47). */
  lang?: string;
  suggestions: string[];
  /** The words around it. */
  before?: string;
  after?: string;
  /** Where it is, when the editor says ("Slide 2, notes"). */
  where?: string;
}

export interface SpellingSource {
  /** The next issue from where the check stands, shown selected; null once the check is
   *  complete. `restart`: begin again (Check Again, a new check). */
  next(restart: boolean): Promise<SpellIssue | null>;
  /** Ignore Once: the check goes on past this one. */
  ignoreOnce(issue: SpellIssue): Promise<void>;
  /** Ignore All: right everywhere for the rest of the session. */
  ignoreAll(issue: SpellIssue): Promise<void>;
  /** Add to Dictionary: Key's user dictionary, every document and deck. */
  addToDictionary(issue: SpellIssue): Promise<void>;
  /** Change this one to `to`, or with `all` every one of the same word. */
  change(issue: SpellIssue, to: string, all: boolean): Promise<void>;
  /** Add to AutoCorrect: typing the word becomes `to` from now on. */
  addToAutoCorrect?(issue: SpellIssue, to: string): Promise<void>;
  /** Opens the AutoCorrect options. */
  autoCorrectOptions?(): void;
  readAloud?(issue: SpellIssue): void;
  /** Whether the document or selection moved off the issue since it was shown. */
  stale?(issue: SpellIssue): Promise<boolean>;
  /** Issues left in the document (null: not known). */
  left?(): number | null;
}

/** What the pane shows for an editor: the issue, the check complete, or nothing yet. */
interface Walk {
  issue: SpellIssue | null;
  done: boolean;
  /** Counts checks started (the pane starts one when it moves). */
  started: number;
  busy: boolean;
  error: string | null;
}

class SpellingWalk {
  state: Walk = { issue: null, done: false, started: 0, busy: false, error: null };
  private listeners = new Set<() => void>();
  constructor(readonly source: SpellingSource) {}
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  get = () => this.state;
  private set(next: Partial<Walk>) {
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }
  /** Runs `action` (when given), then moves to the next issue. */
  async step(action: (() => Promise<unknown>) | null, restart = false): Promise<void> {
    if (this.state.busy) return;
    this.set({ busy: true, error: null, ...(restart ? { started: this.state.started + 1 } : {}) });
    try {
      if (action) await action();
      const issue = await this.source.next(restart);
      this.set({ issue, done: !issue, busy: false });
    } catch (e) {
      this.set({ busy: false, error: errorText(e) });
    }
  }
}

const walks = new WeakMap<EditorController, SpellingWalk>();
const sources = new WeakMap<EditorRegistry, (editor: EditorController) => SpellingSource>();

function walkOf(editor: EditorController): SpellingWalk | null {
  let w = walks.get(editor);
  if (!w) {
    let make: ((editor: EditorController) => SpellingSource) | undefined;
    for (let r: EditorRegistry | undefined = editor.registry; r && !make; r = r.parent) make = sources.get(r);
    if (!make) return null;
    w = new SpellingWalk(make(editor));
    walks.set(editor, w);
  }
  return w;
}

/** Starts a check from where the document stands and shows the pane (F7, Review › Spelling & Grammar). */
export async function checkSpelling(editor: EditorController): Promise<void> {
  const w = walkOf(editor);
  if (!w) return;
  editor.togglePane(SPELLING_PANE, true);
  await w.step(null, true);
}

const STALE = "The document or selection changed. Check again to continue.";

export function SpellingPane({ editor }: { editor: EditorController }) {
  const w = walkOf(editor);
  const empty = { issue: null, done: false, started: 0, busy: false, error: null };
  const walk = useSyncExternalStore(w?.subscribe ?? (() => () => {}), w?.get ?? (() => empty));
  const { issue } = walk;
  const [to, setTo] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setTo(issue?.suggestions[0] ?? issue?.word ?? "");
    setStale(false);
    setNote(null);
    setMenu(null);
  }, [issue]);
  // Moving off the flagged word makes the issue stale (Word's Editor pane).
  const selection = useEditorState((st) => st.selection);
  useEffect(() => {
    if (!issue || !w?.source.stale) return;
    let live = true;
    w.source.stale(issue).then(
      (s) => live && setStale(s),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [w, issue, selection]);
  if (!w) return <Placeholder>Spelling & Grammar isn't available here.</Placeholder>;
  const source = w.source;
  const act = (fn: (() => Promise<unknown>) | null) => {
    if (stale) return setNote(STALE);
    void w.step(fn);
  };
  const again = () => void w.step(null, true);
  if (!issue && !walk.done)
    return walk.error ? (
      <div>
        <Notice tone="bad">{walk.error}</Notice>
        <PaneButton onClick={again}>Check Again</PaneButton>
      </div>
    ) : (
      <Placeholder>{walk.busy ? "Checking…" : "Run Spelling & Grammar from the Review tab, or press F7, to check spelling and grammar."}</Placeholder>
    );
  if (!issue)
    return (
      <div>
        <Notice tone="good">The spelling and grammar check is complete.</Notice>
        <PaneButton onClick={again}>Check Again</PaneButton>
      </div>
    );
  const spelling = issue.kind === "spelling";
  const target = to.trim();
  const canChange = !!target && target !== issue.word;
  const left = source.left?.() ?? null;
  return (
    <div aria-busy={walk.busy || undefined}>
      <PaneSection title={spelling ? "Spelling" : "Grammar"} aside={issue.lang ? <span className="kdxp-badge" title="Proofing language">{languageName(issue.lang)}</span> : undefined}>
        <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>{spelling ? "Not in Dictionary" : issue.message || "Possible grammar issue"}</p>
        <div className="kdxp-card" style={{ display: "flex", alignItems: "flex-start", gap: 6, fontFamily: "var(--kx-font-serif)", fontSize: 13 }}>
          <span style={{ flex: 1 }}>
            {issue.before}
            <span className="kdxp-flag" data-kind={issue.kind}>
              {issue.word}
            </span>
            {issue.after}
          </span>
          {source.readAloud && (
            <IconButton label="Read Aloud" onClick={() => (stale ? setNote(STALE) : source.readAloud!(issue))}>
              <Glyph name="play" />
            </IconButton>
          )}
        </div>
        {issue.where && <p style={{ margin: "4px 4px 0", color: "var(--kx-text-3)", fontSize: 11 }}>{issue.where}</p>}
      </PaneSection>
      <PaneSection title="Suggestions">
        {issue.suggestions.length === 0 ? (
          <p style={{ margin: "0 4px", color: "var(--kx-text-3)", fontStyle: "italic" }}>(no suggestions)</p>
        ) : (
          <div role="list">
            {issue.suggestions.map((s) => (
              <div key={s} role="listitem" style={{ position: "relative" }}>
                <button
                  type="button"
                  className="kdxp-row"
                  title={`Change “${issue.word}” to “${s}”`}
                  onClick={() => (setTo(s), act(() => source.change(issue, s, false)))}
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
                    <button type="button" role="menuitem" className="kdxp-row" onClick={() => (setMenu(null), act(() => source.change(issue, s, true)))}>
                      Change All
                    </button>
                    {spelling && source.addToAutoCorrect && (
                      <button
                        type="button"
                        role="menuitem"
                        className="kdxp-row"
                        onClick={() => {
                          setMenu(null);
                          if (stale) return setNote(STALE);
                          source.addToAutoCorrect!(issue, s).then(
                            () => setNote(`“${issue.word}” will be corrected to “${s}” as you type.`),
                            (e) => setNote(errorText(e)),
                          );
                        }}
                      >
                        Add to AutoCorrect
                      </button>
                    )}
                    {source.autoCorrectOptions && (
                      <button type="button" role="menuitem" className="kdxp-row" onClick={() => (setMenu(null), source.autoCorrectOptions!())}>
                        AutoCorrect Options…
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </PaneSection>
      <form
        style={{ margin: "4px 0 0" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canChange) act(() => source.change(issue, target, false));
        }}
      >
        <label className="kdxp-field">
          <span>Change to</span>
          <input className="kdxp-text" maxLength={1024} value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => e.stopPropagation()} aria-label="Change to" />
        </label>
      </form>
      <div className="kdxp-actions">
        <PaneButton onClick={() => act(() => source.ignoreOnce(issue))} disabled={walk.busy}>
          Ignore Once
        </PaneButton>
        {spelling && (
          <PaneButton onClick={() => act(() => source.ignoreAll(issue))} disabled={walk.busy}>
            Ignore All
          </PaneButton>
        )}
        {spelling && (
          <PaneButton onClick={() => act(() => source.addToDictionary(issue))} disabled={walk.busy}>
            Add to Dictionary
          </PaneButton>
        )}
      </div>
      <div className="kdxp-actions">
        <PaneButton variant="primary" onClick={() => act(() => source.change(issue, target, false))} disabled={walk.busy || !canChange}>
          Change
        </PaneButton>
        <PaneButton onClick={() => act(() => source.change(issue, target, true))} disabled={walk.busy || !canChange}>
          Change All
        </PaneButton>
      </div>
      {left !== null && left > 1 && (
        <p style={{ margin: "10px 4px 0", color: "var(--kx-text-3)", fontSize: 11 }}>
          {left} issues left
        </p>
      )}
      {(note || walk.error || stale) && (
        <div style={{ marginTop: 10 }}>
          <Notice tone={walk.error ? "bad" : note && !stale ? "good" : "warn"}>{walk.error ?? note ?? STALE}</Notice>
          {(stale || walk.error) && <PaneButton onClick={again}>Check Again</PaneButton>}
        </div>
      )}
    </div>
  );
}

/** Registers the Spelling & Grammar pane in `registry` (an editor kind's), the `review.spelling`
 *  command that starts a check, and the source each of its editors checks with. */
export function registerSpellingPane(registry: EditorRegistry, source: (editor: EditorController) => SpellingSource): void {
  sources.set(registry, source);
  pane({ id: SPELLING_PANE, title: SPELLING_TITLE, side: "right", width: 320, component: SpellingPane }, registry);
  registry.registerUiCommand("review.spelling", (editor) => checkSpelling(editor));
}

/** F7 checks spelling and grammar, ⇧F7 opens the Thesaurus, in both editors (before the host's
 *  keymap sees them); once per editor. */
export function attachProofingKeys(editor: EditorController): void {
  if (keyed.has(editor)) return;
  keyed.add(editor);
  editor.onKey((e) => {
    if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey) return false;
    void editor.run(e.shiftKey ? "review.thesaurus" : "review.spelling");
    return true;
  });
}
const keyed = new WeakSet<EditorController>();
