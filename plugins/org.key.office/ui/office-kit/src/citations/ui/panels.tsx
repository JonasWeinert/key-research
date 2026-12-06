// References › Citations, the Check References pane and the Convert Citations sheet.
import { useEffect, useState } from "react";
import type { EditorController } from "../../state/editor";
import { CHECK_PANE, CITATIONS_PANE, CONVERT_DIALOG, type CitationController } from "../controller";
import { useEditor, useEditorState } from "../../state/editor";
import { StatusItem } from "../../ribbon/status";
import { Sheet } from "../../dialogs/Sheet";
import { originName } from "../model";
import { citationCountLabel, citationsPaneTip } from "../surface";
import { InlineIcon as Icon, type AppIconName, type IconName } from "../../icons";
import { useCiteState, useController } from "./hooks";

export { CONVERT_DIALOG };

/** The status bar's Citations item (documents and decks): how many citations there are, and the
 *  Citations pane, open or closed (⌃⌘⇧C does the same). Always there, so the pane is a click away
 *  whatever ribbon tab shows. */
export function CitationsStatusItem() {
  const editor = useEditor();
  const c = useController(editor);
  const state = useCiteState(c);
  const open = useEditorState((s) => s.panes.includes(CITATIONS_PANE));
  if (!c || !state) return null;
  const label = citationCountLabel({ ready: state.ready, citations: [...state.citations, ...state.foreign] });
  return <StatusItem icon="citation" label={label} pressed={open} tip={citationsPaneTip(open)} onClick={() => editor.togglePane(CITATIONS_PANE)} />;
}

function GroupButton({ icon, label, title, onClick, disabled, large, badge, pressed, badgeTone, iconOnly }: { icon: IconName | AppIconName; label: string; title?: string; onClick(): void; disabled?: boolean; large?: boolean; badge?: number; pressed?: boolean; badgeTone?: "count"; iconOnly?: boolean }) {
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
      icon="citation"
      label="Citations"
      title="Citations: every citation and source in this document (⌃⌘⇧C)"
      badge={count}
      badgeTone="count"
      pressed={paneOpen}
      onClick={() => editor.togglePane(CITATIONS_PANE)}
    />
  );
  const bibliography = <GroupButton iconOnly={compact} icon="bibliography" label="Bibliography" title="Insert the bibliography here (or update it)" onClick={() => void c.session.insertBibliography()} />;
  const refresh = <GroupButton iconOnly={compact} icon="sync" label={state.rendering ? "Refreshing…" : "Refresh"} title="Refresh: format every citation and the bibliography again" disabled={state.rendering} onClick={() => void c.session.refresh(true)} />;
  const check = <GroupButton iconOnly={compact} icon="references" label="Check References" badge={problems} disabled={!c.provider.check} onClick={() => editor.togglePane(CHECK_PANE)} />;
  const convert = (
    <GroupButton
      iconOnly={compact}
      icon="convert"
      label="Convert Citations"
      title={state.foreign.length ? "Convert Citations: Zotero, Mendeley, EndNote, Citavi, Word and other citations to Key citations" : "No other managers’ citations in this document"}
      disabled={!state.foreign.length}
      onClick={() => editor.openDialog(CONVERT_DIALOG)}
    />
  );
  const style = (
    <label className="kd-cite-style" title={state.roundTrip && state.roundTrip.support !== "weak" ? `Citation style (saved as ${state.roundTrip.manager}’s style too)` : "Citation style"}>
      {!compact && <span>Style</span>}
      <select aria-label="Citation style" value={state.style} onChange={(e) => void c.chooseStyle(e.target.value)}>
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
  const insert = <GroupButton large icon="cite" label="Insert Citation" title="Insert Citation (⌃⌘C), or type @ in the text" onClick={() => void c.insertCitation()} />;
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

/** Convert Citations; opened for a style change (`props.style`), it says why first and changes the
 *  style once the citations are converted (Cancel keeps the style as it was). */
export function ConvertDialog({ editor, props, close }: { editor: EditorController; props?: Record<string, unknown>; close: () => void }) {
  const c = useController(editor);
  const state = useCiteState(c);
  const forStyle = typeof props?.style === "string" ? props.style : null;
  const styleName = forStyle === null ? "" : forStyle === "" ? "the default style" : `“${state?.styles.find((s) => s.id === forStyle)?.title ?? forStyle}”`;
  const [done, setDone] = useState(false);
  const foreign = state?.foreign ?? [];
  const kinds = [...new Set(foreign.map((f) => (f.kind === "other" ? `other:${f.manager ?? ""}` : f.kind)))];
  const kindOf = (f: (typeof foreign)[number]) => (f.kind === "other" ? `other:${f.manager ?? ""}` : f.kind);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(kinds));
  const [mode, setMode] = useState<"keep" | "library" | "inbox">("keep");
  const ids = foreign.filter((f) => chosen.has(kindOf(f))).map((f) => f.id);
  const works = c ? [...new Set(ids.flatMap((id) => c.library.worksOf(id)))] : [];
  const inLib = works.filter((w) => w?.status === "certain").length;
  const likely = works.filter((w) => w?.status === "likely").length;
  const none = works.filter((w) => w && w.csl && (w.status === "none" || w.status === "likely" || w.status === "unknown")).length;
  const bare = works.filter((w) => !w || (!w.csl && w.status !== "certain")).length;
  const run = async (ctl: CitationController) => {
    await ctl.convertCitations(ids, mode);
    if (forStyle !== null) {
      // Converted: now every Key citation, the converted ones too, takes the style.
      await ctl.session.setStyle(forStyle);
      close();
      return;
    }
    setDone(true);
  };
  const title = forStyle !== null ? "Convert citations to change the style" : "Convert citations to Key";
  return (
    <Sheet
      title={title}
      name="key-citations-convert"
      width={480}
      close={close}
      noCancel={done}
      cancelLabel={forStyle !== null ? "Cancel" : "Keep as they are"}
      okLabel={done ? "Done" : forStyle !== null ? `Convert ${ids.length} and Change Style` : `Convert ${ids.length}`}
      okDisabled={!done && (!c || !ids.length)}
      onOk={done ? close : () => (c ? run(c) : undefined)}
    >
      <div className="kd-cite-sheet">
        {done ? (
          <p>Done. The Citations pane shows what each citation cites now.</p>
        ) : (
          <>
            {forStyle !== null && (
              <p className="kd-cite-sheet-why">
                Only Key citations follow the document’s style. This document’s {listOf(kinds.map((k) => originName(foreign.find((f) => kindOf(f) === k)!)))} citations were
                formatted by {kinds.length === 1 ? "that manager" : "those managers"} and keep their formatting until they are Key citations. Convert them, and every citation and the
                bibliography is formatted in {styleName}.
              </p>
            )}
            <p>Key citations are formatted in this document’s style with your other citations. Works already in your library are cited from it; choose what happens to the others.</p>
            <ul className="kd-cite-sheet-list">
              {kinds.map((kind) => {
                const list = foreign.filter((f) => kindOf(f) === kind);
                return (
                  <li key={kind}>
                    <label className="kd-cite-check">
                      <input type="checkbox" checked={chosen.has(kind)} onChange={(e) => setChosen((s) => (e.target.checked ? new Set([...s, kind]) : new Set([...s].filter((k) => k !== kind))))} />
                      {list.length} {originName(list[0])} citation{list.length === 1 ? "" : "s"}
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="kd-cite-sheet-note">
              {works.length} works: {inLib} in your library{likely ? `, ${likely} likely (confirm them in the Citations pane)` : ""}, {none} not{bare ? `; ${bare} without details stay as they are` : ""}.
            </p>
            <div className="kd-cite-sheet-list" role="radiogroup" aria-label="Works not in your library">
              <label className="kd-cite-check">
                <input type="radio" name="kd-convert-mode" checked={mode === "keep"} onChange={() => setMode("keep")} /> Keep them in this document only
              </label>
              <label className="kd-cite-check">
                <input type="radio" name="kd-convert-mode" checked={mode === "library"} disabled={!c?.provider.addWorks} onChange={() => setMode("library")} /> Add them to your library
              </label>
              <label className="kd-cite-check">
                <input type="radio" name="kd-convert-mode" checked={mode === "inbox"} disabled={!c?.provider.addWorks} onChange={() => setMode("inbox")} /> Send them to your Inbox to review
              </label>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
