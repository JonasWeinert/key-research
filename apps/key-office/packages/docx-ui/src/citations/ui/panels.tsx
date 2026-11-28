// References › Citations, the Check References pane and the Convert Citations sheet.
import { useEffect, useState } from "react";
import type { EditorController } from "../../state/editor";
import { CHECK_PANE, CITATIONS_PANE, type CitationController } from "../controller";
import { useEditorState } from "../../state/editor";
import { FOREIGN_NAMES } from "../model";
import { Icon, type IconName } from "./icons";
import { useCiteState, useController } from "./hooks";

export const CONVERT_DIALOG = "key-citations.convert";

function GroupButton({ icon, label, title, onClick, disabled, large, badge, pressed, badgeTone, iconOnly }: { icon: IconName; label: string; title?: string; onClick(): void; disabled?: boolean; large?: boolean; badge?: number; pressed?: boolean; badgeTone?: "count"; iconOnly?: boolean }) {
  return (
    <button
      type="button"
      className={`kd-cite-rb${large ? " is-large" : ""}${iconOnly ? " is-icon" : ""}`}
      title={title ?? label}
      aria-label={iconOnly ? label : undefined}
      disabled={disabled}
      onClick={onClick}
      aria-pressed={pressed}
      data-badge-tone={badgeTone}
    >
      <span className="kd-cite-rb-icon">
        <Icon name={icon} size={large ? 22 : 14} />
        {!!badge && <span className="kd-cite-rb-badge">{badge}</span>}
      </span>
      {!iconOnly && <span className="kd-cite-rb-label">{label}</span>}
    </button>
  );
}

/** References › Citations. Full size: large buttons and labelled rows; `compact` (a narrow
 *  window): Insert Citation stays large, the rest become icon buttons and narrow menus. */
export function CitationsGroup({ editor, compact }: { editor: EditorController; compact?: boolean }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const paneOpen = useEditorState((s) => s.panes.includes(CITATIONS_PANE));
  if (!c || !state) {
    return <div className="kd-cite-group kd-cite-group--off">Citations need Key’s library</div>;
  }
  const problems = (state.issues ?? []).filter((i) => i.severity !== "info").length;
  const count = state.citations.length + state.foreign.length;
  const pane = (
    <GroupButton
      large={!compact}
      iconOnly={compact}
      icon="pane"
      label="Citations"
      title="Citations: every citation and source in this document"
      badge={count}
      badgeTone="count"
      pressed={paneOpen}
      onClick={() => editor.togglePane(CITATIONS_PANE)}
    />
  );
  const bibliography = <GroupButton iconOnly={compact} icon="list" label="Bibliography" title="Insert the bibliography here (or update it)" onClick={() => void c.session.insertBibliography()} />;
  const refresh = <GroupButton iconOnly={compact} icon="sync" label={state.rendering ? "Refreshing…" : "Refresh"} title="Refresh: format every citation and the bibliography again" disabled={state.rendering} onClick={() => void c.session.refresh(true)} />;
  const check = <GroupButton iconOnly={compact} icon="warning" label="Check References" badge={problems} disabled={!c.provider.check} onClick={() => editor.togglePane(CHECK_PANE)} />;
  const convert = (
    <GroupButton
      iconOnly={compact}
      icon="book"
      label="Convert Citations"
      title={state.foreign.length ? "Convert Citations: Zotero, Mendeley, EndNote, Citavi, Word and other citations to Key citations" : "No other managers’ citations in this document"}
      disabled={!state.foreign.length}
      onClick={() => editor.openDialog(CONVERT_DIALOG)}
    />
  );
  const style = (
    <label className="kd-cite-style" title="Citation style">
      {!compact && <span>Style</span>}
      <select aria-label="Citation style" value={state.style} onChange={(e) => void c.session.setStyle(e.target.value)}>
        {/* "" = the style chosen in Key's Settings (as notes' "Default style"). */}
        <option value="">Default style</option>
        {state.style && !state.styles.some((s) => s.id === state.style) && <option value={state.style}>{state.style}</option>}
        {state.styles.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
    </label>
  );
  const language = state.locales.length > 0 && (
    <label className="kd-cite-style" title="Citation language">
      {!compact && <span>Language</span>}
      <select aria-label="Citation language" value={state.locale ?? ""} onChange={(e) => void c.session.setLocale(e.target.value || undefined)}>
        <option value="">Style default</option>
        {state.locales.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
  const insert = <GroupButton large icon="quote" label="Insert Citation" title="Insert Citation (⌃⌘C), or type @ in the text" onClick={() => void c.insertCitation()} />;
  if (compact)
    return (
      <div className="kd-cite-group is-compact">
        {insert}
        <div className="kd-cite-group-col">
          {pane}
          {bibliography}
          {refresh}
        </div>
        <div className="kd-cite-group-col">
          {check}
          {convert}
        </div>
        <div className="kd-cite-group-col">
          {style}
          {language}
        </div>
      </div>
    );
  return (
    <div className="kd-cite-group">
      {insert}
      {pane}
      <div className="kd-cite-group-col">
        {bibliography}
        {refresh}
        {check}
      </div>
      <div className="kd-cite-group-col">
        {style}
        {language}
        {convert}
      </div>
    </div>
  );
}

const SEVERITY_LABEL = { error: "Problem", warning: "Warning", info: "Note" } as const;

export function CheckPane({ editor }: { editor: EditorController; close: () => void }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    if (c) void c.session.check().finally(() => setChecking(false));
  }, [c]);
  if (!c || !state) return <div className="kd-check-clean">Citations need Key’s library.</div>;
  const issues = state.issues ?? [];
  return (
    <div className="kd-check-pane">
      <div className="kd-check-head">
        <span>{state.citations.length === 1 ? "1 citation" : `${state.citations.length} citations`}</span>
        <button type="button" className="kd-check-again" disabled={state.checking} onClick={() => void c.session.check()}>
          Check again
        </button>
      </div>
      {state.failed && (
        <div className="kd-check-issue" data-severity="error">
          <span className="kd-check-icon"><Icon name="warning" size={13} /></span>
          <span className="kd-check-message">Citations couldn’t be formatted: {state.failed}</span>
        </div>
      )}
      {state.missing.length > 0 && (
        <div className="kd-check-issue" data-severity="warning">
          <span className="kd-check-icon"><Icon name="warning" size={13} /></span>
          <span className="kd-check-message">
            {state.missing.length === 1 ? "1 cited work isn’t" : `${state.missing.length} cited works aren’t`} in your library or the document; {state.missing.length === 1 ? "its citation keeps" : "their citations keep"} the text it had.
          </span>
        </div>
      )}
      {issues.length === 0 ? (
        <div className="kd-check-clean">
          {checking || state.checking ? (
            "Checking…"
          ) : (
            <>
              <Icon name="check" size={14} /> No problems found
            </>
          )}
        </div>
      ) : (
        <ul className="kd-check-list">
          {issues.map((issue, i) => (
            <li key={`${issue.id}-${i}`} className="kd-check-issue" data-severity={issue.severity}>
              <span className="kd-check-icon" title={SEVERITY_LABEL[issue.severity]}>
                <Icon name={issue.severity === "info" ? "info" : "warning"} size={13} />
              </span>
              <span className="kd-check-text">
                <span className="kd-check-message">{issue.message}</span>
                <span className="kd-check-actions">
                  {issue.citations.length > 0 && (
                    <button type="button" onClick={() => void c.showCitation(issue.citations[0])}>
                      {issue.citations.length > 1 ? `Show (${issue.citations.length})` : "Show"}
                    </button>
                  )}
                  <button type="button" onClick={() => c.openSource({ id: issue.id })}>
                    Open source
                  </button>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConvertDialog({ editor, close }: { editor: EditorController; props?: Record<string, unknown>; close: () => void }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ converted: number; kept: number } | null>(null);
  const foreign = state?.foreign ?? [];
  const kinds = [...new Set(foreign.map((f) => f.kind))] as (keyof typeof FOREIGN_NAMES)[];
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(kinds));
  const canImport = !!c?.provider.importEmbedded;
  const withData = foreign.filter((f) => chosen.has(f.kind) && f.embedded?.length).length;
  const run = async (convert: CitationController) => {
    setBusy(true);
    try {
      setResult(await convert.session.convert(foreign.filter((f) => chosen.has(f.kind)).map((f) => f.id)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="kd-cite-sheet" role="dialog" aria-label="Convert citations">
      <h2>Convert citations to Key</h2>
      {result ? (
        <p>
          {result.converted === 1 ? "1 citation is now a Key citation" : `${result.converted} citations are now Key citations`}
          {result.kept ? `; ${result.kept} stayed as they were (their works couldn’t be added to your library)` : ""}.
        </p>
      ) : (
        <>
          <p>
            Key adds the works these citations cite to your library, from the details the citations carry, and formats them in this document’s style. Citations whose works can’t be added stay as they are.
          </p>
          <ul className="kd-cite-sheet-list">
            {kinds.map((kind) => {
              const n = foreign.filter((f) => f.kind === kind).length;
              return (
                <li key={kind}>
                  <label className="kd-cite-check">
                    <input
                      type="checkbox"
                      checked={chosen.has(kind)}
                      onChange={(e) => setChosen((s) => (e.target.checked ? new Set([...s, kind]) : new Set([...s].filter((k) => k !== kind))))}
                    />
                    {n} {FOREIGN_NAMES[kind]} citation{n === 1 ? "" : "s"}
                  </label>
                </li>
              );
            })}
          </ul>
          {(!canImport || withData === 0) && <p className="kd-cite-sheet-note">{!canImport ? "Importing works isn’t available here." : "These citations carry no details Key can import."}</p>}
        </>
      )}
      <div className="kd-cite-sheet-actions">
        {result ? (
          <button type="button" className="kd-cite-submit" onClick={close}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="kd-cite-cancel" onClick={close}>
              Keep as they are
            </button>
            <button type="button" className="kd-cite-submit" disabled={!c || busy || !canImport || withData === 0} onClick={() => c && void run(c)}>
              {busy ? "Converting…" : "Convert"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
