// Spelling (Review › Proofing › Spelling, F7, the status bar's proofing item): PowerPoint's walk
// through the presentation's misspelt and repeated words — slides, tables and notes — one at a
// time, each shown selected on its slide. Ignore / Ignore All / Add / Change / Change All, and for a
// repeated word Delete; a grammar issue shows its rule and its fixes. The words come from
// `SpellingSource` (spelling-source.ts: the host's proofing).
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText } from "@key/office-kit/dialogs/engine";
import { ListBox, TextInput } from "@key/office-kit/dialogs/fields";
import { Button, Note, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { issueKey, nextIssue, type SpellingIssue } from "./params";
import { engineSpelling, type DictionaryInfo, type HostIssue } from "./spelling-source";
import "./format.css";

const where = (i: SpellingIssue) => `Slide ${i.slide + 1}${i.notes ? ", notes" : i.row !== undefined ? ", table" : ""}`;

const SpellingDialog: DialogComponent = ({ editor, close }) => {
  const source = useRef(engineSpelling(editor)).current;
  const [list, setList] = useState<HostIssue[] | null>(null);
  const [at, setAt] = useState(-1);
  const [dict, setDict] = useState<DictionaryInfo | null>(null);
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Words skipped with Ignore All (sent to every check), and single places skipped with Ignore.
  const ignoreAll = useRef<string[]>([]);
  const ignoreOnce = useRef(new Set<string>());

  /** Reads the issues again and moves to the first one at or after `from`. */
  const check = useCallback(
    async (from = 0) => {
      const issues = await source.check(ignoreAll.current);
      const i = nextIssue(issues, ignoreOnce.current, Math.min(from, Math.max(0, issues.length - 1)));
      setList(issues);
      setAt(i);
      const issue = issues[i];
      setTo(issue && !issue.repeated ? (issue.suggestions[0] ?? issue.word) : "");
      if (issue) await source.reveal(issue);
    },
    [source],
  );

  useEffect(() => {
    void source.dictionary().then(setDict);
    check().catch((e) => setError(errorText(e)));
  }, [source, check]);

  const issue = list && at >= 0 ? list[at] : null;
  const act = async (fn: () => Promise<unknown>, from = at) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      await check(Math.max(0, from));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const ignore = () => issue && act(async () => void ignoreOnce.current.add(issueKey(issue)), at + 1);
  const ignoreEvery = () =>
    issue &&
    act(async () => {
      ignoreAll.current.push(issue.word);
      await source.ignoreAll(issue);
    });
  const add = () => issue && act(() => source.addToDictionary(issue.word));
  const change = (all: boolean) => issue && to.trim() && act(() => source.change(issue, to.trim(), all));
  const remove = () => issue && act(() => source.deleteRepeated(issue));

  const done = list !== null && !issue;
  const grammar = issue?.kind === "grammar";
  const left = (list ?? []).filter((i) => !ignoreOnce.current.has(issueKey(i))).length;
  return (
    <Sheet title="Spelling" width={480} close={close} name="spelling" noCancel okLabel={done ? "OK" : "Close"} onOk={close} error={error}>
      {dict && !dict.available && (
        <Note>
          No {dict.lang} dictionary is installed, so only common misspellings are found. Add a Hunspell .aff/.dic pair to {dict.folders[0] ?? "a dictionaries folder"}.
        </Note>
      )}
      {list === null && <p className="kpx-fmt-status">Checking the presentation…</p>}
      {done && <p className="kpx-fmt-status">The spelling check is complete.</p>}
      {issue && (
        <div className="kpx-fmt-spell">
          <div className="kpx-fmt-spell-main">
            <div className="kpx-fmt-spell-head">
              <span>{issue.repeated ? "Repeated Word" : grammar ? issue.message || "Grammar" : "Not in Dictionary"}</span>
              <small>
                {where(issue)}
                {issue.lang ? ` · ${issue.lang}` : ""}
              </small>
            </div>
            <div className="kpx-fmt-spell-word">{issue.word}</div>
            {!issue.repeated && (
              <>
                <label className="kdx-field" onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), void change(false))}>
                  <span>Change to</span>
                  <TextInput value={to} onChange={setTo} onEnterOwn label="Change to" />
                </label>
                <ListBox
                  label="Suggestions"
                  height={132}
                  items={issue.suggestions.map((s) => ({ value: s, label: s }))}
                  value={issue.suggestions.includes(to) ? to : null}
                  onChange={setTo}
                  onActivate={(s) => (setTo(s), void act(() => source.change(issue, s, false)))}
                  empty="(no suggestions)"
                />
              </>
            )}
          </div>
          <div className="kpx-fmt-spell-buttons">
            {issue.repeated ? (
              <>
                <Button variant="primary" onClick={() => void remove()} disabled={busy}>Delete</Button>
                <Button onClick={() => void ignore()} disabled={busy}>Ignore</Button>
              </>
            ) : (
              <>
                <Button onClick={() => void ignore()} disabled={busy}>Ignore</Button>
                {!grammar && <Button onClick={() => void ignoreEvery()} disabled={busy}>Ignore All</Button>}
                {!grammar && <Button onClick={() => void add()} disabled={busy}>Add</Button>}
                <span className="kpx-fmt-spell-gap" />
                <Button variant="primary" onClick={() => void change(false)} disabled={busy || !to.trim() || to.trim() === issue.word}>Change</Button>
                <Button onClick={() => void change(true)} disabled={busy || !to.trim() || to.trim() === issue.word}>Change All</Button>
              </>
            )}
          </div>
        </div>
      )}
      {issue && left > 1 && <Note>{left} issues left in this presentation.</Note>}
    </Sheet>
  );
};

registerDialog("spelling", SpellingDialog);
