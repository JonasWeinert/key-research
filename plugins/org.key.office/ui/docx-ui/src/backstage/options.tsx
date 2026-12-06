// File › Options (egui options.rs, language_packs.rs): pages of settings, each applied at once
// through the command agents use (`file.options`, `view.*`, `readAloud.*`, …). Settings that only
// the egui app had (interface size and theme, display server, default app, updates) are Key's.
import { useEffect, useState, type ReactNode } from "react";
import type { EditorController } from "../state/editor";
import { dialogFor, useEditorState } from "../state/editor";
import { arr, bool, Btn, Choice, engine, errorText, num, obj, Row, Section, setUnits, str, TextField, useAsync, type Unit } from "../dialogs/b/kit";
import { ErrorLine, hasUi, MAX_RECENT, Page, readPref, writePref } from "./shared";
import { InlineIcon as Icon } from "@key/office-kit/icons";

export const OPTION_PANES = [
  ["general", "General"],
  ["display", "Display"],
  ["proofing", "Proofing"],
  ["save", "Save"],
  ["language", "Language"],
  ["accessibility", "Accessibility"],
  ["advanced", "Advanced"],
] as const;
type Pane = (typeof OPTION_PANES)[number][0];

const REGIONS = ["en-US", "en-CA", "en-GB", "en-AU", "en-IN", "es-MX", "es-ES", "pt-BR", "fr-FR", "de-DE", "it-IT", "pl-PL", "ru-RU", "ja-JP", "zh-CN", "ko-KR"];
const UNITS: [string, string][] = [
  ["inches", "Inches"],
  ["centimeters", "Centimeters"],
  ["millimeters", "Millimeters"],
  ["points", "Points"],
  ["picas", "Picas"],
];
const KIT_UNIT: Record<string, Unit> = { inches: "in", centimeters: "cm", millimeters: "mm", points: "pt", picas: "pt" };
const PAPER = [
  ["document", "Document's own"],
  ["cream", "Cream"],
  ["green", "Green"],
  ["gray", "Gray"],
];
const NUMERALS = [
  ["arabic", "Arabic (1, 2, 3)"],
  ["hindi", "Hindi (١, ٢, ٣)"],
  ["context", "Context"],
  ["system", "System"],
];

const display = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: "language" });
  } catch {
    return null;
  }
})();
export const languageName = (tag: string) => {
  try {
    return display?.of(tag) ?? tag;
  } catch {
    return tag;
  }
};

type Opts = Record<string, unknown>;

function Bool({ label, hint, value, onChange, disabled }: { label: ReactNode; hint?: ReactNode; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <Row label={label} hint={hint} disabled={disabled}>
      <input type="checkbox" role="switch" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: "var(--kx-accent)" }} />
    </Row>
  );
}

/** A text setting committed on Enter or blur, not on every keystroke (a half-typed path would bind). */
function TextSetting({ value, onCommit, placeholder, width = 260 }: { value: string; onCommit: (v: string) => void; placeholder?: string; width?: number }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <TextField
      value={draft}
      onChange={setDraft}
      placeholder={placeholder}
      style={{ maxWidth: width }}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => e.key === "Enter" && draft !== value && onCommit(draft)}
    />
  );
}

export function OptionsPage({ editor, pane: initial }: { editor: EditorController; pane?: string; leave?: () => void }) {
  const [pane, setPane] = useState<Pane>(() => (OPTION_PANES.some(([p]) => p === initial) ? (initial as Pane) : "general"));
  useEffect(() => {
    if (initial && OPTION_PANES.some(([p]) => p === initial)) setPane(initial as Pane);
  }, [initial]);
  const [opts, setOpts] = useState<Opts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const view = useAsync(() => engine<Opts>(editor, "view.state"), []);
  const commands = useEditorState((s) => s.commands);
  useEffect(() => {
    // `file.options` without a setting also asks the UI to show this page; we are on it.
    engine<Opts>(editor, "file.options", { pane }).then(setOpts, (e) => setError(errorText(e)));
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const u = str(opts?.units);
    if (KIT_UNIT[u]) setUnits(KIT_UNIT[u]);
  }, [opts?.units]);
  const options = async (params: Opts) => {
    try {
      setError(null);
      setOpts(await engine<Opts>(editor, "file.options", params));
    } catch (e) {
      setError(errorText(e));
    }
  };
  const run = async (id: string, params?: unknown, after?: () => void) => {
    try {
      setError(null);
      await engine(editor, id, params);
      after?.();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const v = view.data ?? {};
  const o = opts ?? {};
  const marks = obj(o.marks);
  const openTool = (dialogId: string, command: string) => {
    if (dialogFor(dialogId)) editor.openDialog(dialogId);
    else void editor.run(command);
  };

  let body: ReactNode = null;
  if (!opts) body = <div className="kdxb-loading">Loading…</div>;
  else if (pane === "general") {
    body = (
      <>
        <Section title="Personalize" note="New comments and tracked changes are recorded under this name and these initials.">
          <Row label="User name">
            <TextSetting value={str(o.author)} onCommit={(author) => void options({ author })} />
          </Row>
          <Row label="Initials">
            <TextSetting value={str(o.initials)} onCommit={(initials) => void options({ initials })} width={90} />
          </Row>
        </Section>
        <Section title="Page">
          <Row label="Screen paper color" hint="Screen only: printing and exports keep the document's colors.">
            <Choice value={str(commands["view.paperColor"]?.value, "document")} options={PAPER.map(([value, label]) => ({ value, label }))} onChange={(value) => void run("view.paperColor", { value })} />
          </Row>
          <Bool label="Dark page (white text on black)" hint="Like View › Switch Modes. Saving, printing and PDFs are unchanged." value={bool(v.darkMode)} onChange={(value) => void run("view.darkMode", { value }, view.reload)} />
        </Section>
      </>
    );
  } else if (pane === "display") {
    const mark = (key: string, label: string) => <Bool key={key} label={label} value={bool(marks[key])} onChange={(on) => void options({ marks: { [key]: on } })} />;
    body = (
      <>
        <Section title="Always show these formatting marks" note="These marks show even when Show/Hide ¶ is off.">
          {mark("tabs", "Tab characters")}
          {mark("spaces", "Spaces")}
          {mark("paragraphs", "Paragraph marks")}
          {mark("hidden", "Hidden text")}
          <Bool label="Show all formatting marks" value={bool(v.marks)} onChange={(value) => void run("view.marks", { value }, view.reload)} />
        </Section>
        <Section title="Page display">
          <Bool label="Show rulers" value={bool(v.ruler)} onChange={(value) => void run("view.ruler", { value }, view.reload)} />
          <Row label="Numerals">
            <Choice value={str(v.numeral, "arabic")} options={NUMERALS.map(([value, label]) => ({ value, label }))} onChange={(value) => void run("view.numeral", { value }, view.reload)} />
          </Row>
        </Section>
      </>
    );
  } else if ((pane === "proofing" || pane === "language") && editor.host.proofing) {
    // The host keeps spelling, AutoCorrect, the dictionary and languages for every editor.
    const host = editor.host.proofing;
    body = (
      <Section title={pane === "proofing" ? "Proofing" : "Language"} note="Spelling, grammar, AutoCorrect, the custom dictionary and proofing languages are set for every document, presentation and note in one place.">
        <Row label="Spelling & AutoCorrect">
          <Btn size="small" onClick={() => host.openSettings(pane === "proofing" ? "spelling" : "language")}>
            Open Settings…
          </Btn>
        </Row>
      </Section>
    );
  } else if (pane === "proofing") {
    body = <Proofing o={o} options={options} openTool={openTool} />;
  } else if (pane === "save") {
    body = <SavePane editor={editor} autosave={!!commands["file.autosave"]?.checked} setError={setError} />;
  } else if (pane === "language") {
    body = <LanguagePane editor={editor} o={o} options={options} />;
  } else if (pane === "accessibility") {
    body = <AccessibilityPane editor={editor} />;
  } else if (pane === "advanced") {
    const flag = (key: string, label: string, hint?: string) => <Bool key={key} label={label} hint={hint} value={bool(o[key])} onChange={(on) => void options({ [key]: on })} />;
    const region = o.regionFromSystem ? "auto" : (() => {
      const r = obj(o.region);
      return r.territory ? `${str(r.language)}-${str(r.territory)}` : str(r.language);
    })();
    const uiToggle = (id: string, label: string, hint?: string) =>
      hasUi(id) ? <Bool key={id} label={label} hint={hint} value={!!commands[id]?.checked} onChange={(value) => void editor.run(id, { value })} /> : null;
    body = (
      <>
        <Section title="Editing">
          {flag("typingReplacesSelection", "Typing replaces selected text")}
          {flag("insertKeyOvertype", "Use the Insert key to switch overtype on and off")}
          {flag("overtype", "Overtype (typing replaces the characters after the caret)")}
          {uiToggle("ui.alignmentGuides", "Show alignment guides when moving pictures and shapes", "Moved objects snap to the page's edges and centre, the margins and other objects.")}
          {uiToggle("ui.caretAnimation", "Animate the caret (it glides and fades)")}
        </Section>
        <Section title="Display">
          <Row label="Recent documents to show">
            <RecentCount />
          </Row>
          <Row label="Measurement units">
            <Choice
              value={o.unitsFromRegion ? "auto" : str(o.units, "inches")}
              options={[{ value: "auto", label: `Automatic (${UNITS.find(([u]) => u === o.units)?.[1] ?? "Inches"})` }, ...UNITS.map(([value, label]) => ({ value, label }))]}
              onChange={(units) => void options({ units })}
            />
          </Row>
          <Row label="Region" hint="The paper new documents start on, the default units and the decimal separator.">
            <Choice
              value={REGIONS.includes(region) || region === "auto" ? region : "auto"}
              options={[{ value: "auto", label: "Automatic" }, ...REGIONS.map((r) => ({ value: r, label: r }))]}
              onChange={(value) => void options({ region: value })}
            />
          </Row>
          {uiToggle("ui.keytips", "Show KeyTips (⌥ or F10)")}
        </Section>
        <Section title="File locations">
          <Row label="User templates" hint="File › New lists the templates here under Personal.">
            <TextSetting value={str(o.userTemplatesFolder)} placeholder="Key's templates folder" onCommit={(t) => void options({ userTemplatesFolder: t.trim() || "auto" })} />
          </Row>
        </Section>
        <Section title="Customize">
          <Row label="Keyboard shortcuts">
            <Btn size="small" onClick={() => openTool("customizeKeyboard", "tools.customizeKeyboard")}>Customize…</Btn>
          </Row>
          <Row label="Ribbon and Quick Access Toolbar">
            <Btn size="small" onClick={() => openTool("customizeRibbon", "tools.customizeRibbon")}>Customize…</Btn>
          </Row>
        </Section>
      </>
    );
  }
  return (
    <Page title="Options">
      <div className="kbs-options">
        <nav className="kbs-options-nav" aria-label="Options pages">
          {OPTION_PANES.map(([id, label]) => (
            <button key={id} type="button" aria-current={pane === id} onClick={() => setPane(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div>
          <ErrorLine error={error} />
          {body}
        </div>
      </div>
    </Page>
  );
}

function RecentCount() {
  const [n, setN] = useState(() => readPref("recentCount", 25));
  return (
    <input
      className="kdxb-input"
      type="number"
      min={0}
      max={MAX_RECENT}
      value={n}
      style={{ width: 64, textAlign: "right" }}
      onChange={(e) => {
        const v = Math.max(0, Math.min(MAX_RECENT, Math.round(Number(e.target.value) || 0)));
        setN(v);
        writePref("recentCount", v);
      }}
    />
  );
}

function Proofing({ o, options, openTool }: { o: Opts; options: (p: Opts) => Promise<void>; openTool: (d: string, c: string) => void }) {
  const [word, setWord] = useState("");
  const words = arr<string>(o.dictionary);
  const flag = (key: string, label: string, disabled?: boolean) => <Bool key={key} label={label} value={bool(o[key])} disabled={disabled} onChange={(on) => void options({ [key]: on })} />;
  const ok = !!word.trim() && !/\s/.test(word.trim());
  const add = () => ok && void options({ addWords: [word.trim()] }).then(() => setWord(""));
  return (
    <>
      <Section title="AutoCorrect">
        <Row label="Change how Key corrects and formats text as you type">
          <Btn size="small" onClick={() => openTool("autoCorrect", "tools.autocorrect")}>AutoCorrect Options…</Btn>
        </Row>
      </Section>
      <Section title="When correcting spelling">
        {flag("ignoreUppercase", "Ignore words in UPPERCASE")}
        {flag("ignoreNumbers", "Ignore words that contain numbers")}
        {flag("ignoreInternet", "Ignore web and file addresses")}
      </Section>
      <Section title="As you type">
        {flag("checkSpelling", "Check spelling as you type")}
        {flag("markGrammar", "Mark grammar errors as you type", !o.checkSpelling)}
      </Section>
      <Section title="Custom dictionary" note="Add to Dictionary on a misspelled word puts it here.">
        <Row label="Dictionary file" hint="Empty uses custom-dictionary.txt in Key's settings.">
          <TextSetting value={str(o.customDictionary)} placeholder="custom-dictionary.txt" onCommit={(t) => void options({ customDictionary: t.trim() || "auto" })} />
        </Row>
        {words.length > 0 && (
          <div className="kbs-words">
            {words.map((w) => (
              <span key={w} className="kbs-word">
                {w}
                <button type="button" aria-label={`Remove ${w}`} onClick={() => void options({ removeWords: [w] })}>
                  <Icon name="close" size={8} />
                </button>
              </span>
            ))}
          </div>
        )}
        <Row>
          <TextField value={word} onChange={setWord} placeholder="New word" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} data-enter />
          <Btn size="small" disabled={!ok} onClick={add}>Add</Btn>
        </Row>
      </Section>
    </>
  );
}

function SavePane({ editor, autosave, setError }: { editor: EditorController; autosave: boolean; setError: (e: string | null) => void }) {
  const privacy = useAsync(() => engine<Opts>(editor, "file.privacy", {}), []);
  const set = async (params: Opts) => {
    try {
      setError(null);
      await engine(editor, "file.privacyOptions", params);
      privacy.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const p = privacy.data ?? {};
  return (
    <>
      <Section title="Save documents" note="AutoSave writes your changes to the file a moment after you stop typing.">
        <Bool label="AutoSave documents saved to a file" value={autosave} onChange={(value) => void engine(editor, "file.autosave", { value }).catch((e) => setError(errorText(e)))} />
      </Section>
      <Section title="Privacy for this document" note="Saved with the document and honoured whenever it is saved; the open document keeps its real names and dates.">
        <Bool label="Remove my name from comments, changes and file properties when saving" value={bool(p.removePersonalInfo)} onChange={(removePersonalInfo) => void set({ removePersonalInfo })} />
        <Bool label="Leave out the date and time of comments and tracked changes when saving" value={bool(p.removeDateTime)} onChange={(removeDateTime) => void set({ removeDateTime })} />
      </Section>
    </>
  );
}

function AccessibilityPane({ editor }: { editor: EditorController }) {
  const status = useAsync(() => engine<Opts>(editor, "readAloud.status"), []);
  const [rate, setRate] = useState<number | null>(null);
  const s = status.data ?? {};
  const shown = rate ?? num(s.rate, 1);
  return (
    <Section title="Read Aloud">
      <Row label="Reading speed">
        <input
          type="range"
          min={0.5}
          max={3}
          step={0.05}
          value={shown}
          style={{ width: 180, accentColor: "var(--kx-accent)" }}
          onChange={(e) => setRate(Number(e.target.value))}
          onPointerUp={() => rate != null && void engine(editor, "readAloud.speed", { value: rate }).then(status.reload)}
          onKeyUp={() => rate != null && void engine(editor, "readAloud.speed", { value: rate }).then(status.reload)}
        />
        <span style={{ width: 40, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{shown.toFixed(2)}×</span>
      </Row>
      <Bool label="Skip citations and bibliography" value={bool(s.skipCitations)} onChange={(value) => void engine(editor, "readAloud.skipCitations", { value }).then(status.reload)} />
    </Section>
  );
}

// ── Language (language_packs.rs) ─────────────────────────────────────────

interface Packs {
  packs: { locale: string; name: string; size: number; licence: string; spelling: boolean; hyphenation: boolean; installed: boolean }[];
  languages: { tags: string | string[]; pack: string | null; installed: boolean; size: number; proofing: string; default: boolean }[];
  installing: { locale: string; done: number; total: number }[];
  refreshing: boolean;
  errors: Record<string, string>;
  network: boolean;
  available: boolean;
}

const PROOFING: Record<string, string> = {
  built_in: "Built in",
  installed: "Installed",
  own_dictionary: "Your own dictionary",
  system_dictionary: "System dictionary",
  not_available: "Not available yet",
  grammar_built_in: "Grammar built in",
  install: "",
};
const size = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

function LanguagePane({ editor, o, options }: { editor: EditorController; o: Opts; options: (p: Opts) => Promise<void> }) {
  const lang = useEditorState((s) => s.format.lang ?? null);
  const packs = useAsync(() => engine<Packs>(editor, "proof.packs", {}), []);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const p = packs.data;
  const busy = !!p && (p.installing.length > 0 || p.refreshing);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(packs.reload, 800);
    return () => clearInterval(t);
  }, [busy, packs.reload]);
  const act = async (id: string, params: unknown) => {
    try {
      setError(null);
      await engine(editor, id, params);
      packs.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const tagOf = (l: Packs["languages"][number]) => (Array.isArray(l.tags) ? l.tags[0] : l.tags) ?? "";
  const notListed = (p?.packs ?? []).filter((x) => !x.installed && !p?.languages.some((l) => l.pack === x.locale));
  return (
    <>
      <Section title="Proofing language">
        <Row label={lang ? `The text at the insertion point is in ${languageName(lang)}.` : "Set the language of text in Review › Language."} />
      </Section>
      <Section title="Your languages" note="English, the languages of this document and every installed language pack. Language packs add spelling dictionaries and hyphenation.">
        {!p && <div className="kdxb-loading">Loading…</div>}
        {p?.languages.map((l, i) => {
          const tag = tagOf(l);
          const running = l.pack ? p.installing.find((i) => i.locale === l.pack) : undefined;
          const err = l.pack ? p.errors[l.pack] : undefined;
          return (
            <div key={`${tag}:${l.pack ?? ""}:${i}`} className="kbs-lang">
              <span>
                <strong>
                  {languageName(tag)}
                  {l.default && <span className="kbs-faint"> (default)</span>}
                </strong>
                <small>{Array.isArray(l.tags) ? l.tags.join(", ") : tag}</small>
                {err && <small style={{ color: "var(--kx-red)" }}>{err}</small>}
              </span>
              <span className="kbs-status">
                {running ? (
                  <span className="kbs-progress" title={`${Math.round((running.done / Math.max(1, running.total)) * 100)}%`}>
                    <span style={{ width: `${Math.min(100, (running.done / Math.max(1, running.total)) * 100)}%` }} />
                  </span>
                ) : (
                  PROOFING[l.proofing] ?? l.proofing
                )}
              </span>
              <span className="kdxb-inline" style={{ flexWrap: "nowrap" }}>
                {l.pack && !l.installed && (l.proofing === "install" || l.proofing === "grammar_built_in") && !running && (
                  <Btn size="small" onClick={() => void act("proof.installPack", { locale: l.pack })}>
                    {l.proofing === "install" ? `Install (${size(l.size)})` : `Install spelling (${size(l.size)})`}
                  </Btn>
                )}
                {!l.default && <Btn size="small" variant="ghost" onClick={() => void act("review.language.preferred", { lang: tag })}>Set as Default</Btn>}
                {l.installed && l.pack && (
                  <Btn size="small" variant="danger" disabled={busy} onClick={() => void act("proof.removePack", { locale: l.pack })}>
                    Remove
                  </Btn>
                )}
              </span>
            </div>
          );
        })}
        {p && (
          <Row>
            {adding == null ? (
              <Btn size="small" disabled={!p.available} onClick={() => setAdding(notListed[0]?.locale ?? "")}>
                Add a Language…
              </Btn>
            ) : (
              <>
                <Choice value={adding} options={notListed.map((x) => ({ value: x.locale, label: `${x.name} (${size(x.size)})` }))} onChange={setAdding} />
                <Btn size="small" onClick={() => setAdding(null)}>Cancel</Btn>
                <Btn size="small" variant="primary" disabled={!adding} onClick={() => void act("proof.installPack", { locale: adding }).then(() => setAdding(null))}>
                  Install
                </Btn>
              </>
            )}
            <Btn size="small" variant="ghost" disabled={!p.network || p.refreshing} onClick={() => void act("proof.packs", { refresh: true })}>
              {p.refreshing ? "Getting the list…" : "Refresh List"}
            </Btn>
          </Row>
        )}
        {p && !p.available && <Row label={<span className="kbs-faint">Language packs need Key's font store folder, and there is none on this computer.</span>} />}
        {p && p.available && !p.network && <Row label={<span className="kbs-faint">Downloading is off, so packs can't be installed from here yet.</span>} />}
      </Section>
      <ErrorLine error={error ?? packs.error ?? p?.errors[""] ?? null} />
      <Section title="Dictionaries" note="Hunspell .aff and .dic files in this folder are used before the system's; an installed language pack after it.">
        <Row label="Dictionaries folder">
          <TextSetting value={str(o.dictionariesFolder)} placeholder="None" onCommit={(t) => void options({ dictionariesFolder: t.trim() || "auto" })} />
        </Row>
        {arr<Opts>(o.dictionaries).map((d, i) => (
          <Row key={`${str(d.language)}:${str(d.file)}:${i}`} label={languageName(str(d.language))}>
            <span className="kbs-faint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "rtl", maxWidth: 320 }} title={str(d.file)}>
              {d.file ? str(d.file) : "No dictionary found"}
            </span>
          </Row>
        ))}
      </Section>
    </>
  );
}
