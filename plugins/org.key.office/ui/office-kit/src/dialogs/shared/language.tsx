// Language: the shared body of Word's and PowerPoint's Review › Language dialog. The proofing
// language to mark the selected text (or all text) as, and Do Not Check Spelling. A binding says
// how its editor reads where the selection stands, the languages it lists, which fields it has
// (Word: Detect automatically, Set As Default; PowerPoint: Apply to selected text or the whole
// presentation), and what OK runs.
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { checkNote, languageName, QUICK_LANGUAGES, sameLanguage, useProofLanguages, type ProofLanguage } from "../../proofing/languages";
import { Btn, Check, dialog, errorText, ListBox, Radios, Row, Section, Sheet, useRun } from "../form";

export { languageName, sameLanguage };

/** The languages listed: `tags` (or the host's languages, with how each is spelled), plus `own`
 *  when it isn't among them, by name. */
export function languageList(tags: (string | ProofLanguage)[], own: string): { key: string; label: string; detail: string }[] {
  const list: ProofLanguage[] = tags.map((t) => (typeof t === "string" ? { tag: t, check: "dictionary" } : t));
  const all = list.some((t) => sameLanguage(own, t.tag)) ? list : [...list, { tag: own, check: "dictionary" as const }];
  return all
    .map((t) => ({ key: t.tag, label: languageName(t.tag), detail: [t.tag, checkNote(t.check)].filter(Boolean).join(" · ") }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Where the selection stands as the dialog opens. */
export interface LanguageStart {
  lang: string;
  noProof: boolean;
  detect: boolean;
  /** Mark all text (the whole document or presentation). */
  whole: boolean;
  /** There is a selection to mark (else only the whole is offered). */
  canSelect?: boolean;
}

export interface LanguageState {
  lang: string;
  noProof: boolean;
  /** The user changed Do Not Check Spelling. */
  touched: boolean;
  detect: boolean;
  whole: boolean;
}

/** What a binding's OK sees. */
export interface LanguageContext {
  editor: EditorController;
  props: Record<string, unknown>;
  state: LanguageState;
  start: LanguageStart;
  /** Runs an engine command, shows its error, and closes unless `keepOpen`. */
  run: (id: string, params?: unknown, keepOpen?: boolean) => Promise<unknown>;
}

/** How an editor drives the Language dialog. */
export interface LanguageBinding {
  /** The languages listed while the host's (`proof.languages`, the same in every editor) aren't
   *  known (tests, an older host). */
  languages?: string[];
  /** Read on each render, as the editor's state stands; the dialog keeps the first. */
  start(editor: EditorController, props: Record<string, unknown>): LanguageStart;
  /** What the editor reads later (PowerPoint's Do Not Check Spelling from the shape). */
  refine?(editor: EditorController, props: Record<string, unknown>): Promise<Partial<Pick<LanguageStart, "lang" | "noProof">>>;
  /** "Detect language automatically". */
  detect: boolean;
  /** How the whole is chosen: Word's check box, or PowerPoint's Apply to: radio buttons. */
  scope: { kind: "check"; label: string } | { kind: "radio"; selected: string; whole: string };
  /** The list's titles for the selection and for the whole. */
  titles: { selected: string; whole: string };
  ok(ctx: LanguageContext): Promise<unknown>;
  /** Set As Default: runs it and answers the status line shown. */
  setDefault?(ctx: LanguageContext): Promise<string>;
  note?: ReactNode;
}

export function LanguageDialog({ editor, props: given, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: LanguageBinding }) {
  const props = given ?? {};
  const start = binding.start(editor, props);
  const [first] = useState(start);
  const [lang, setLang] = useState(start.lang);
  const [noProof, setNoProof] = useState(start.noProof);
  const [touched, setTouched] = useState(false);
  const touchedRef = useRef(false);
  touchedRef.current = touched;
  const [detect, setDetect] = useState(start.detect);
  const [whole, setWhole] = useState(start.whole);
  const [status, setStatus] = useState<string | null>(null);
  const { run, error, setError } = useRun(editor, close);
  const initialLang = start.lang;
  const host = useProofLanguages(editor, initialLang);
  const list = useMemo(() => languageList(host ?? binding.languages ?? QUICK_LANGUAGES, initialLang), [host, binding.languages, initialLang]);
  const picked = list.find((l) => sameLanguage(lang, l.key))?.key ?? null;

  useEffect(() => {
    if (!binding.refine) return;
    let live = true;
    binding
      .refine(editor, props)
      .then((r) => {
        if (!live) return;
        if (r.lang !== undefined) setLang((l) => (l === first.lang ? r.lang! : l));
        if (r.noProof !== undefined) setNoProof((n) => (touchedRef.current ? n : r.noProof!));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ctx = (): LanguageContext => ({ editor, props, state: { lang, noProof, touched, detect, whole }, start, run });
  const accept = () => binding.ok(ctx());
  const setDefault = binding.setDefault;
  const scope = binding.scope;
  return (
    <Sheet
      title="Language"
      onCancel={close}
      onAccept={accept}
      error={error}
      start={
        setDefault && (
          <Btn
            onClick={() =>
              void (async () => {
                try {
                  setError(null);
                  setStatus(await setDefault(ctx()));
                } catch (e) {
                  setError(errorText(e));
                }
              })()
            }
          >
            Set As Default
          </Btn>
        )
      }
    >
      {scope.kind === "radio" && (
        <Section>
          <Row label="Apply to">
            <Radios<"sel" | "all">
              inline
              value={whole ? "all" : "sel"}
              onChange={(v) => setWhole(v === "all")}
              options={[
                { value: "sel", label: scope.selected, disabled: start.canSelect === false },
                { value: "all", label: scope.whole },
              ]}
            />
          </Row>
        </Section>
      )}
      <Section title={whole ? binding.titles.whole : binding.titles.selected}>
        <ListBox label="Languages" items={list} value={picked} onChange={setLang} height={240} />
      </Section>
      <Section>
        <Row>
          <Check checked={noProof} onChange={(v) => (setNoProof(v), setTouched(true))} label="Do not check spelling or grammar" />
        </Row>
        {binding.detect && (
          <Row>
            <Check checked={detect} onChange={setDetect} label="Detect language automatically" />
          </Row>
        )}
        {scope.kind === "check" && (
          <Row>
            <Check checked={whole} onChange={setWhole} label={scope.label} />
          </Row>
        )}
      </Section>
      {binding.note}
      {status && <div className="kdxb-note">{status}</div>}
    </Sheet>
  );
}

/** The Language dialog on `binding`, as a registrable dialog. */
export function languageDialog(binding: LanguageBinding): DialogComponent {
  return ({ editor, props, close }) => <LanguageDialog editor={editor} props={props} close={close} binding={binding} />;
}

/** Registers the Language dialog under `id`, and the commands that open it when run without the input they need. */
export function registerLanguageDialog(registry: EditorRegistry, id: string, binding: LanguageBinding, launchers: Record<string, (params: unknown) => boolean> = {}): void {
  dialog(id, languageDialog(binding), launchers, registry);
}
