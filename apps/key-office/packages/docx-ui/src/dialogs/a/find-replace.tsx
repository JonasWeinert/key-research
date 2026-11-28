// Find and Replace (`find`, `replace`, `goto`: one sheet, three tabs; egui find_replace.rs + find.rs).
// Find: Find Next (`edit.findNext`), Reading Highlight (`edit.advancedFind {highlight}`); Replace:
// Replace (`edit.replace`, Word's: replaces the match when it is selected, then selects the next)
// and Replace All (`edit.replaceAll`); More ▸ the search options every call carries. Go To: a page
// (`+2`/`-1` move from the caret's page, empty steps one on), a bookmark or a paragraph (`edit.goto`).
// The sheet stays open; each action's answer shows under the fields.
import { useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, Button, Check, errorText, Field, ListBox, num, obj, Section, Sheet, str, TextInput, useQuery } from "../shared";
import "./styles.css";

type Tab = "find" | "replace" | "goto";

interface Options {
  matchCase: boolean;
  wholeWord: boolean;
  matchPrefix: boolean;
  matchSuffix: boolean;
  ignorePunct: boolean;
  ignoreSpace: boolean;
  wildcards: boolean;
  regex: boolean;
}

// The session's find state isn't exposed to the UI: the dialog keeps its own between openings.
const memory: { query: string; with: string; options: Options; more: boolean; highlight: boolean } = {
  query: "",
  with: "",
  options: { matchCase: false, wholeWord: false, matchPrefix: false, matchSuffix: false, ignorePunct: false, ignoreSpace: false, wildcards: false, regex: false },
  more: false,
  highlight: false,
};

/** Go To's page box as `edit.goto` params (egui find.rs `goto_page`): empty steps one page on, `+n`/`-n` move from
 * the current page, a number is that page; null for anything else. */
export function gotoPage(text: string): Record<string, number> | null {
  const t = text.trim().replace("−", "-");
  if (!t) return { pageBy: 1 };
  if (t.startsWith("+")) {
    const n = Number(t.slice(1));
    return Number.isInteger(n) && n >= 0 && t.length > 1 ? { pageBy: n } : null;
  }
  if (t.startsWith("-")) {
    const n = Number(t);
    return Number.isInteger(n) ? { pageBy: n } : null;
  }
  const n = Number(t);
  return /^\d+$/.test(t) && n >= 1 ? { page: n } : null;
}

const GOTO_KINDS = [
  { id: "page", label: "Page", hint: "Type +2 or -1 to move from the page you are on." },
  { id: "bookmark", label: "Bookmark", hint: "" },
  { id: "paragraph", label: "Paragraph", hint: "Type a paragraph number." },
] as const;
type GoKind = (typeof GOTO_KINDS)[number]["id"];

const FindReplace: DialogComponent = ({ editor, props, close }) => {
  const asked = str(props?.tab) || str(props?.id) || str(props?.name) || "find";
  const [tab, setTab] = useState<Tab>(asked === "replace" || asked === "goto" ? asked : "find");
  const selection = editor.state.selection;
  const [q, setQ] = useState(() => (!selection.collapsed && selection.text && !selection.text.includes("\n") ? selection.text.slice(0, 255) : memory.query));
  const [w, setW] = useState(memory.with);
  const [o, setO] = useState<Options>(memory.options);
  const [more, setMore] = useState(memory.more);
  const [highlight, setHighlight] = useState(memory.highlight);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [kind, setKind] = useState<GoKind>("page");
  const [target, setTarget] = useState("");
  const [bookmark, setBookmark] = useState<string | null>(null);
  const marks = useQuery<unknown[]>(editor, "bookmarks.list");
  const bookmarks = useMemo(
    () =>
      arr(marks.data)
        .map((b) => (typeof b === "string" ? { name: b, hidden: b.startsWith("_") } : { name: str(obj(b).name), hidden: obj(b).hidden === true || str(obj(b).name).startsWith("_") }))
        .filter((b) => b.name && !b.hidden)
        .map((b) => b.name),
    [marks.data],
  );

  const remember = () => Object.assign(memory, { query: q, with: w, options: o, more, highlight });
  const params = (extra: Record<string, unknown> = {}) => ({ text: q, with: w, ...o, ...extra });
  const opt = (k: keyof Options, v: boolean) =>
    setO((x) => {
      const n = { ...x, [k]: v };
      // Wildcards and regular expressions exclude each other.
      if (k === "wildcards" && v) n.regex = false;
      if (k === "regex" && v) n.wildcards = false;
      return n;
    });
  const pattern = o.wildcards || o.regex;

  const report = async (fn: () => Promise<string>) => {
    remember();
    try {
      setStatus({ text: await fn() });
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    }
  };
  const findNext = () =>
    report(async () => {
      const r = obj(await editor.run("edit.findNext", params({ with: "" })));
      const count = num(r.count) ?? 0;
      if (!count) return "We couldn't find what you're looking for.";
      return `Match ${(num(r.index) ?? 0) + 1} of ${count}`;
    });
  const replace = () =>
    report(async () => {
      const r = obj(await editor.run("edit.replace", params()));
      const remaining = num(r.remaining);
      if (num(r.replaced) && remaining === 0) return "All done. No more matches.";
      return remaining !== null && r.replaced ? `Replaced. ${remaining} remaining.` : "";
    });
  const replaceAll = () =>
    report(async () => {
      const r = obj(await editor.run("edit.replaceAll", params()));
      return `All done. We made ${num(r.replaced) ?? 0} replacements.`;
    });
  const toggleHighlight = () =>
    report(async () => {
      const on = !highlight;
      const r = obj(await editor.run("edit.advancedFind", params({ with: "", highlight: on })));
      setHighlight(on);
      memory.highlight = on;
      return on ? `${num(r.count) ?? 0} items highlighted` : "";
    });
  const go = (p: Record<string, unknown>) =>
    report(async () => {
      await editor.run("edit.goto", p);
      return "";
    });
  const goTo = () => {
    if (kind === "page") {
      const p = gotoPage(target);
      if (!p) return setStatus({ text: "Type a page number, or +2 / -1.", error: true });
      return go(p);
    }
    if (kind === "bookmark") return bookmark ? go({ bookmark }) : undefined;
    const n = Number(target.trim());
    if (!Number.isInteger(n) || n < 1) return setStatus({ text: "Type a paragraph number.", error: true });
    return go({ paragraph: n });
  };

  const disabled = tab !== "goto" && !q;
  const optionsBlock = (
    <Section
      title={more ? "Search Options" : undefined}
      aside={
        <button type="button" className="kdx-button" data-variant="ghost" onClick={() => setMore((m) => !m)}>
          {more ? "Less ▴" : "More ▾"}
        </button>
      }
      plain={!more}
    >
      {more && (
        <div className="kdx-find-options">
          <Check checked={o.matchCase} onChange={(v) => opt("matchCase", v)} label="Match case" />
          <Check checked={o.matchPrefix} onChange={(v) => opt("matchPrefix", v)} label="Match prefix" disabled={pattern} />
          <Check checked={o.wholeWord} onChange={(v) => opt("wholeWord", v)} label="Find whole words only" disabled={pattern} />
          <Check checked={o.matchSuffix} onChange={(v) => opt("matchSuffix", v)} label="Match suffix" disabled={pattern} />
          <Check checked={o.wildcards} onChange={(v) => opt("wildcards", v)} label="Use wildcards" />
          <Check checked={o.ignorePunct} onChange={(v) => opt("ignorePunct", v)} label="Ignore punctuation characters" disabled={pattern} />
          <Check checked={o.regex} onChange={(v) => opt("regex", v)} label="Use regular expressions" />
          <Check checked={o.ignoreSpace} onChange={(v) => opt("ignoreSpace", v)} label="Ignore white-space characters" disabled={pattern} />
        </div>
      )}
    </Section>
  );

  const kindInfo = GOTO_KINDS.find((k) => k.id === kind)!;
  const closeAll = () => {
    remember();
    close();
  };
  return (
    <Sheet
      title="Find and Replace"
      width={560}
      tabs={[
        { id: "find", label: "Find" },
        { id: "replace", label: "Replace" },
        { id: "goto", label: "Go To" },
      ]}
      tab={tab}
      onTab={(t) => {
        setTab(t as Tab);
        setStatus(null);
      }}
      close={closeAll}
      cancelLabel="Close"
      okLabel={tab === "goto" ? (kind === "page" && !target.trim() ? "Next" : "Go To") : "Find Next"}
      okDisabled={disabled || (tab === "goto" && kind === "bookmark" && !bookmark)}
      onOk={tab === "goto" ? goTo : findNext}
      footerStart={
        tab === "find" ? (
          <Button onClick={() => void toggleHighlight()} disabled={!q} pressed={highlight}>
            Reading Highlight
          </Button>
        ) : tab === "goto" && kind === "page" ? (
          <>
            <Button onClick={() => void go({ pageBy: -1 })}>Previous</Button>
          </>
        ) : undefined
      }
      footerEnd={
        tab === "replace" ? (
          <>
            <Button onClick={() => void replace()} disabled={!q}>
              Replace
            </Button>
            <Button onClick={() => void replaceAll()} disabled={!q}>
              Replace All
            </Button>
          </>
        ) : undefined
      }
      name="find"
    >
      {tab !== "goto" ? (
        <>
          <Section>
            <div className="kdx-pad kdx-stack">
              <Field label="Find what">
                <TextInput value={q} onChange={(v) => (setQ(v), setStatus(null))} autoFocus label="Find what" />
              </Field>
              {tab === "replace" && (
                <Field label="Replace with">
                  <TextInput value={w} onChange={setW} label="Replace with" />
                </Field>
              )}
              {(o.matchCase || o.wholeWord || o.wildcards || o.regex || o.matchPrefix || o.matchSuffix || o.ignorePunct || o.ignoreSpace) && (
                <small className="kdx-muted">
                  Options:{" "}
                  {[o.matchCase && "Match case", o.wholeWord && "Whole words", o.wildcards && "Use wildcards", o.regex && "Regular expressions", o.matchPrefix && "Match prefix", o.matchSuffix && "Match suffix", o.ignorePunct && "Ignore punctuation", o.ignoreSpace && "Ignore white-space"]
                    .filter(Boolean)
                    .join(", ")}
                </small>
              )}
            </div>
          </Section>
          {optionsBlock}
        </>
      ) : (
        <div className="kdx-columns" style={{ gridTemplateColumns: "160px 1fr" }}>
          <Section title="Go to what" plain>
            <ListBox
              label="Go to what"
              height={150}
              value={kind}
              onChange={(k) => (setKind(k), setTarget(""), setStatus(null))}
              items={GOTO_KINDS.map((k) => ({ value: k.id, label: k.label }))}
            />
          </Section>
          <Section title={kind === "bookmark" ? "Enter bookmark name" : `Enter ${kindInfo.label.toLowerCase()} number`} plain>
            {kind === "bookmark" ? (
              <ListBox
                label="Bookmark"
                height={150}
                value={bookmark}
                onChange={setBookmark}
                onActivate={(b) => void go({ bookmark: b })}
                items={bookmarks.map((b) => ({ value: b, label: b }))}
                empty={marks.loading ? "Loading…" : "This document has no bookmarks."}
              />
            ) : (
              <>
                <TextInput value={target} onChange={(v) => (setTarget(v), setStatus(null))} autoFocus label={kindInfo.label} />
                <p className="kdx-note">{kindInfo.hint}</p>
              </>
            )}
          </Section>
        </div>
      )}
      <p className="kdx-find-status" role="status" data-tone={status?.error ? "error" : undefined}>
        {status?.text ?? ""}
      </p>
    </Sheet>
  );
};

const open =
  (tab: Tab): DialogComponent =>
  (p) => <FindReplace {...p} props={{ ...p.props, tab: str(p.props?.tab) || tab }} />;
registerDialog("find", open("find"));
registerDialog("replace", open("replace"));
registerDialog("goto", open("goto"));
