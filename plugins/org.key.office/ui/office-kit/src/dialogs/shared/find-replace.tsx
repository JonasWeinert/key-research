// Find and Replace, every editor's: one sheet with Find, Replace and (when the editor has one) Go To
// tabs. The search options, what Find Next / Replace / Replace All / Reading Highlight run and what
// Go To can reach come from the editor's binding; the sheet stays open and each action's answer
// shows under the fields. The text and options are kept between openings (per binding).
import { useEffect, useMemo, useRef, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { Button, Check, errorText, Field, ListBox, Section, Sheet, str, TextInput } from "../index";
import "./insert.css";
import { InlineIcon as Icon } from "../../icons";

export type FindTab = "find" | "replace" | "goto";

/** A search option checkbox. */
export interface FindOption {
  /** Its key in `FindQuery.options` (and usually the command's param). */
  key: string;
  label: string;
  /** Shown in the summary line under the fields when options are folded away. */
  short?: string;
  /** Turning this on turns these off (Use wildcards ↔ Use regular expressions). */
  excludes?: string[];
  /** Disabled while any of these is on (Match prefix while Use wildcards is on). */
  disabledBy?: string[];
}

export interface FindQuery {
  text: string;
  with: string;
  options: Record<string, boolean>;
}

export interface FindContext {
  editor: EditorController;
  /** Per-opening scratch the binding may use (the match it last went to…); cleared when the text or options change. */
  scratch: Record<string, unknown>;
}

/** A Go To target kind: a text box (page, paragraph) or a list (bookmarks). */
export interface GotoKind {
  id: string;
  label: string;
  /** Shown under the text box. */
  hint?: string;
  /** The box's heading (default "Enter <label> number"). */
  prompt?: string;
  /** Pick from a list instead of typing: loaded when the sheet opens. */
  list?: { load: (editor: EditorController) => Promise<string[]>; empty: string };
  /** Offers Previous, and Next while the box is empty (pages). */
  stepper?: boolean;
}

export interface GotoBinding {
  kinds: GotoKind[];
  /** The error to show for what was typed, or null when it can be gone to. */
  validate?: (kind: string, value: string) => string | null;
  go: (editor: EditorController, kind: string, value: string) => Promise<void>;
  /** Previous (a stepper kind). */
  previous?: (editor: EditorController, kind: string) => Promise<void>;
}

/** What an editor's Find and Replace can do. Each action answers the status line's text. */
export interface FindReplaceBinding {
  title?: string;
  /** The tabs offered (default Find and Replace, plus Go To with `goto`). */
  tabs?: FindTab[];
  options: FindOption[];
  /** The options sit behind More ▾ (Word) instead of always showing (PowerPoint). */
  foldOptions?: boolean;
  /** The order the folded options' summary names them in (default: the options' order). */
  summaryOrder?: string[];
  findNext: (ctx: FindContext, q: FindQuery) => Promise<string>;
  replace?: (ctx: FindContext, q: FindQuery) => Promise<string>;
  replaceAll?: (ctx: FindContext, q: FindQuery) => Promise<string>;
  /** Reading Highlight: marks every match (`on`) or clears them. */
  highlight?: (ctx: FindContext, q: FindQuery, on: boolean) => Promise<string>;
  goto?: GotoBinding;
}

interface Memory {
  query: string;
  with: string;
  options: Record<string, boolean>;
  more: boolean;
  highlight: boolean;
}
// The session's find state isn't exposed to the UI: the dialog keeps its own between openings.
const memories = new WeakMap<FindReplaceBinding, Memory>();
function memoryOf(b: FindReplaceBinding): Memory {
  let m = memories.get(b);
  if (!m) {
    m = { query: "", with: "", options: Object.fromEntries(b.options.map((o) => [o.key, false])), more: false, highlight: false };
    memories.set(b, m);
  }
  return m;
}

/** The options after turning `key` to `on`: the ones it excludes go off. */
export function toggleOption(options: FindOption[], state: Record<string, boolean>, key: string, on: boolean): Record<string, boolean> {
  const next = { ...state, [key]: on };
  if (on) for (const k of options.find((o) => o.key === key)?.excludes ?? []) next[k] = false;
  return next;
}

export function FindReplaceBody({ editor, props, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: FindReplaceBinding }) {
  const memory = memoryOf(binding);
  const tabs = binding.tabs ?? (binding.goto ? ["find", "replace", "goto"] : ["find", "replace"]);
  const asked = str(props?.tab) || str(props?.id) || str(props?.name) || "find";
  const [tab, setTab] = useState<FindTab>(tabs.includes(asked as FindTab) ? (asked as FindTab) : "find");
  const selection = editor.state.selection;
  const [q, setQ] = useState(() => (!selection.collapsed && selection.text && !selection.text.includes("\n") ? selection.text.slice(0, 255) : memory.query));
  const [w, setW] = useState(memory.with);
  const [o, setO] = useState<Record<string, boolean>>(memory.options);
  const [more, setMore] = useState(memory.more);
  const [highlight, setHighlight] = useState(memory.highlight);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const goto = binding.goto;
  const [kind, setKind] = useState<string>(goto?.kinds[0]?.id ?? "");
  const [target, setTarget] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<string, { items: string[]; loading: boolean }>>({});
  const scratch = useRef<Record<string, unknown>>({});
  useEffect(() => {
    scratch.current = {};
  }, [q, o]);
  useEffect(() => {
    let live = true;
    for (const k of goto?.kinds ?? []) {
      if (!k.list) continue;
      setLists((l) => ({ ...l, [k.id]: { items: l[k.id]?.items ?? [], loading: true } }));
      k.list.load(editor).then(
        (items) => live && setLists((l) => ({ ...l, [k.id]: { items, loading: false } })),
        () => live && setLists((l) => ({ ...l, [k.id]: { items: [], loading: false } })),
      );
    }
    return () => {
      live = false;
    };
  }, [editor, goto]);

  const remember = () => Object.assign(memory, { query: q, with: w, options: o, more, highlight });
  const query = (): FindQuery => ({ text: q, with: w, options: o });
  const ctx = (): FindContext => ({ editor, scratch: scratch.current });
  const opt = (k: string, v: boolean) => setO((x) => toggleOption(binding.options, x, k, v));
  const disabledOpt = (x: FindOption) => (x.disabledBy ?? []).some((k) => o[k]);

  const report = async (fn: () => Promise<string>) => {
    remember();
    try {
      setStatus({ text: await fn() });
    } catch (e) {
      setStatus({ text: errorText(e), error: true });
    }
  };
  const findNext = () => report(() => binding.findNext(ctx(), query()));
  const replace = () => report(() => binding.replace!(ctx(), query()));
  const replaceAll = () => report(() => binding.replaceAll!(ctx(), query()));
  const toggleHighlight = () =>
    report(async () => {
      const on = !highlight;
      const text = await binding.highlight!(ctx(), query(), on);
      setHighlight(on);
      memory.highlight = on;
      return text;
    });
  const go = (k: string, value: string) =>
    report(async () => {
      await goto!.go(editor, k, value);
      return "";
    });
  const kindInfo = goto?.kinds.find((k) => k.id === kind);
  const goTo = () => {
    if (!goto || !kindInfo) return;
    if (kindInfo.list) return picked ? go(kind, picked) : undefined;
    const problem = goto.validate?.(kind, target) ?? null;
    if (problem) return setStatus({ text: problem, error: true });
    return go(kind, target);
  };

  const shown = useMemo(() => {
    const order = binding.summaryOrder ?? binding.options.map((x) => x.key);
    return order.map((k) => binding.options.find((x) => x.key === k)).filter((x): x is FindOption => !!x && !!o[x.key]);
  }, [binding.options, binding.summaryOrder, o]);
  const disabled = tab !== "goto" && !q;
  const optionBoxes = (
    <div className="kdx-find-options">
      {binding.options.map((x) => (
        <Check key={x.key} checked={!!o[x.key]} onChange={(v) => opt(x.key, v)} label={x.label} disabled={disabledOpt(x)} />
      ))}
    </div>
  );
  const optionsBlock = binding.foldOptions ? (
    <Section
      title={more ? "Search Options" : undefined}
      aside={
        <button type="button" className="kdx-button" data-variant="ghost" onClick={() => setMore((m) => !m)}>
          {more ? "Less" : "More"} <Icon name={more ? "chevronUp" : "chevronDown"} size={10} />
        </button>
      }
      plain={!more}
    >
      {more && optionBoxes}
    </Section>
  ) : binding.options.length ? (
    <Section plain>{optionBoxes}</Section>
  ) : null;

  const closeAll = () => {
    remember();
    close();
  };
  const tabLabels: Record<FindTab, string> = { find: "Find", replace: "Replace", goto: "Go To" };
  return (
    <Sheet
      title={binding.title ?? "Find and Replace"}
      width={560}
      tabs={tabs.length > 1 ? tabs.map((id) => ({ id, label: tabLabels[id] })) : undefined}
      tab={tab}
      onTab={(t) => {
        setTab(t as FindTab);
        setStatus(null);
      }}
      close={closeAll}
      cancelLabel="Close"
      okLabel={tab === "goto" ? (kindInfo?.stepper && !target.trim() ? "Next" : "Go To") : "Find Next"}
      okDisabled={disabled || (tab === "goto" && !!kindInfo?.list && !picked)}
      onOk={tab === "goto" ? goTo : findNext}
      footerStart={
        tab === "find" && binding.highlight ? (
          <Button onClick={() => void toggleHighlight()} disabled={!q} pressed={highlight}>
            Reading Highlight
          </Button>
        ) : tab === "goto" && kindInfo?.stepper && goto?.previous ? (
          <>
            <Button onClick={() => void report(async () => (await goto.previous!(editor, kind), ""))}>Previous</Button>
          </>
        ) : undefined
      }
      footerEnd={
        tab === "replace" ? (
          <>
            {binding.replace && (
              <Button onClick={() => void replace()} disabled={!q}>
                Replace
              </Button>
            )}
            {binding.replaceAll && (
              <Button onClick={() => void replaceAll()} disabled={!q}>
                Replace All
              </Button>
            )}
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
              {binding.foldOptions && shown.length > 0 && (
                <small className="kdx-muted">
                  Options:{" "}
                  {shown
                    .map((x) => x.short ?? x.label)
                    .filter(Boolean)
                    .join(", ")}
                </small>
              )}
            </div>
          </Section>
          {optionsBlock}
        </>
      ) : (
        goto &&
        kindInfo && (
          <div className="kdx-columns" style={{ gridTemplateColumns: "160px 1fr" }}>
            <Section title="Go to what" plain>
              <ListBox
                label="Go to what"
                height={150}
                value={kind}
                onChange={(k) => (setKind(k), setTarget(""), setStatus(null))}
                items={goto.kinds.map((k) => ({ value: k.id, label: k.label }))}
              />
            </Section>
            <Section title={kindInfo.prompt ?? `Enter ${kindInfo.label.toLowerCase()} number`} plain>
              {kindInfo.list ? (
                <ListBox
                  label={kindInfo.label}
                  height={150}
                  value={picked}
                  onChange={setPicked}
                  onActivate={(b) => void go(kind, b)}
                  items={(lists[kind]?.items ?? []).map((b) => ({ value: b, label: b }))}
                  empty={lists[kind]?.loading !== false ? "Loading…" : kindInfo.list.empty}
                />
              ) : (
                <>
                  <TextInput value={target} onChange={(v) => (setTarget(v), setStatus(null))} autoFocus label={kindInfo.label} />
                  <p className="kdx-note">{kindInfo.hint ?? ""}</p>
                </>
              )}
            </Section>
          </div>
        )
      )}
      <p className="kdx-find-status" role="status" data-tone={status?.error ? "error" : undefined}>
        {status?.text ?? ""}
      </p>
    </Sheet>
  );
}

/** Registers Find and Replace under `id` opening on `tab` (Find, Replace or Go To). */
export function registerFindReplaceDialog(registry: EditorRegistry, id: string, binding: FindReplaceBinding, tab: FindTab = "find"): void {
  const Dialog: DialogComponent = ({ editor, props, close }) => <FindReplaceBody editor={editor} props={{ ...props, tab: str(props?.tab) || tab }} close={close} binding={binding} />;
  registry.registerDialog(id, Dialog);
}
