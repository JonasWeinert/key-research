// Key Settings › Spelling & AutoCorrect: the one setup notes, text fields, canvas text and the
// office editors share (main/spelling.ts, docs/spelling.md): the spell checker, checking as you
// type and grammar, Key's dictionary, the words ignored this session, and the AutoCorrect list.
// The office editors' Proofing options, AutoCorrect Options and Custom Dictionary open here.
import { useEffect, useMemo, useState } from "react";
import { Group, Row } from "./Settings";
import { Icon } from "./icons";
import { DEFAULT_AUTOCORRECT, dictionaryWord, MAX_FROM, MAX_TO, type AutoCorrectEntry, type SpellingSetting } from "../shared/spelling";
import { dictionary, getSpelling, ignoredWords, onSpellingChanged, setSpelling, systemReplacements } from "./spelling/client";
import "./spelling-settings.css";

const mac = typeof navigator !== "undefined" && /Macintosh/.test(navigator.userAgent);

export default function SpellingSettings() {
  const [s, setS] = useState<SpellingSetting | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void getSpelling().then(setS, (e) => setError(String(e)));
    return onSpellingChanged((c) => c.setting && setS(c.setting));
  }, []);
  const save = (patch: Partial<SpellingSetting>) =>
    void setSpelling(patch).then(
      (next) => (setS(next), setError(null)),
      (e) => setError(String(e).replace(/^Error: /, "")),
    );
  if (!s) return <div className="kx-settings-loading">{error ?? "Reading the spelling settings…"}</div>;
  const browser = s.engine === "browser";
  return (
    <div className="kx-spelling" data-engine={s.engine}>
      <Group
        title="Spell checker"
        footer={
          browser
            ? mac
              ? "Chromium's checker, as in Key's notes and text fields. On a Mac it asks macOS's spell checker, which picks each word's language from the languages in System Settings › Keyboard › Text Input."
              : "Chromium's checker, as in Key's notes and text fields."
            : "Documents and presentations are spelled by macOS in each text's own language (Review › Language), with Key's grammar rules. Notes and text fields stay with Chromium's checker, which asks macOS too."
        }
      >
        <Row label="Check spelling with" detail="Notes, text fields, canvas text, documents and presentations.">
          <select className="kx-settings-select" aria-label="Check spelling with" value={s.engine} onChange={(e) => save({ engine: e.target.value as SpellingSetting["engine"] })}>
            <option value="browser">The browser's checker (Chromium)</option>
            {mac && <option value="system">macOS's spell checker</option>}
          </select>
        </Row>
        <Row label="Check spelling as you type" detail="Everywhere in Key. A document can still turn it off for itself (Review › Proofing).">
          <input type="checkbox" className="kx-switch" aria-label="Check spelling as you type" checked={s.checkAsYouType} onChange={(e) => save({ checkAsYouType: e.target.checked })} />
        </Row>
        <Row label="Mark grammar as you type" detail={browser ? "Only with macOS's spell checker: the browser's checker has no grammar." : "In documents and presentations."}>
          <input type="checkbox" className="kx-switch" aria-label="Mark grammar as you type" disabled={browser} checked={!browser && s.grammar} onChange={(e) => save({ grammar: e.target.checked })} />
        </Row>
      </Group>
      <DictionaryGroup />
      <IgnoredGroup />
      <AutoCorrectGroup setting={s} onChange={(autocorrect) => save({ autocorrect: { ...s.autocorrect, ...autocorrect } })} />
      {error && <p className="kx-settings-footnote kx-spelling-error">{error}</p>}
    </div>
  );
}

function DictionaryGroup() {
  const [words, setWords] = useState<string[] | null>(null);
  const [file, setFile] = useState("");
  const [word, setWord] = useState("");
  const [error, setError] = useState<string | null>(null);
  const change = (c: { add?: string[]; remove?: string[] } = {}) =>
    dictionary(c).then(
      (r) => (setWords(r.words), setFile(r.file), setError(null), true),
      (e) => (setError(String(e).replace(/^Error: /, "")), false),
    );
  useEffect(() => {
    void change();
    return onSpellingChanged((c) => c.dictionary && void change());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ok = dictionaryWord(word);
  const add = async () => ok && (await change({ add: [ok] })) && setWord("");
  return (
    <Group
      title="Key's dictionary"
      footer={`Add to Dictionary in a note, a field, a document or a presentation puts a word here, for every language.${mac ? " Key gives the words to macOS's spell checker too, so notes and text fields accept them." : ""}${file ? ` Saved in ${file}.` : ""}`}
    >
      <div className="kx-settings-row kx-settings-row-wide">
        <div className="kx-spelling-add">
          <input
            className="kx-settings-select"
            placeholder="Add a word"
            aria-label="Add a word to Key's dictionary"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void add())}
            spellCheck={false}
            data-no-autocorrect
          />
          <button className="kx-settings-button" disabled={!ok} onClick={() => void add()}>
            Add
          </button>
        </div>
        <ul className="kx-spelling-words" aria-label="Words in Key's dictionary">
          {words === null && <li className="kx-spelling-empty">Reading…</li>}
          {words?.length === 0 && <li className="kx-spelling-empty">No words yet</li>}
          {words?.map((w) => (
            <li key={w}>
              <span>{w}</span>
              <button className="kx-spelling-remove" aria-label={`Remove ${w}`} title="Remove" onClick={() => void change({ remove: [w] })}>
                <Icon name="close" size={9} />
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="kx-spelling-error">{error}</p>}
      </div>
    </Group>
  );
}

function IgnoredGroup() {
  const [words, setWords] = useState<string[]>([]);
  useEffect(() => {
    const read = () => void ignoredWords().then(setWords, () => undefined);
    read();
    return onSpellingChanged((c) => c.ignored && read());
  }, []);
  if (!words.length) return null;
  return (
    <Group title="Ignored until Key quits" footer="Ignore All on a word leaves it unmarked everywhere for this session.">
      <div className="kx-settings-row kx-settings-row-wide">
        <ul className="kx-spelling-words" aria-label="Ignored words">
          {words.map((w) => (
            <li key={w}>
              <span>{w}</span>
            </li>
          ))}
        </ul>
      </div>
    </Group>
  );
}

function AutoCorrectGroup({ setting, onChange }: { setting: SpellingSetting; onChange: (patch: Partial<SpellingSetting["autocorrect"]>) => void }) {
  const ac = setting.autocorrect;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [system, setSystem] = useState<AutoCorrectEntry[] | null>(null);
  useEffect(() => {
    if (mac && ac.systemReplacements) void systemReplacements().then(setSystem, () => setSystem([]));
  }, [ac.systemReplacements]);
  const typed = from.trim();
  const shown = useMemo(() => ac.entries.filter((e) => !typed || e.from.toLowerCase().startsWith(typed.toLowerCase())), [ac.entries, typed]);
  const existing = ac.entries.find((e) => e.from === typed);
  const valid = !!typed && !/\s/.test(typed) && [...typed].length <= MAX_FROM && [...to].length <= MAX_TO && !/[\r\n]/.test(to);
  const put = () => {
    if (!valid) return;
    onChange({ entries: [...ac.entries.filter((e) => e.from !== typed), { from: typed, to }] });
    setFrom("");
    setTo("");
  };
  const remove = () => {
    onChange({ entries: ac.entries.filter((e) => e.from !== typed) });
    setFrom("");
    setTo("");
  };
  const isDefault = JSON.stringify(ac.entries) === JSON.stringify(DEFAULT_AUTOCORRECT);
  return (
    <Group title="AutoCorrect" footer="One list for notes, text fields, canvas text, documents and presentations. A word is replaced when you type the space or punctuation after it; ⌘Z takes it back.">
      <Row label="Replace text as you type">
        <input type="checkbox" className="kx-switch" aria-label="Replace text as you type" checked={ac.replaceText} onChange={(e) => onChange({ replaceText: e.target.checked })} />
      </Row>
      <Row label="Capitalize the first letter of sentences">
        <input type="checkbox" className="kx-switch" aria-label="Capitalize the first letter of sentences" checked={ac.capitalizeSentences} onChange={(e) => onChange({ capitalizeSentences: e.target.checked })} />
      </Row>
      {mac && (
        <Row
          label="Use macOS's text replacements"
          detail={ac.systemReplacements && system ? `${system.length} from System Settings › Keyboard › Text Replacements; Key's list wins for the same text.` : "The replacements in System Settings › Keyboard › Text Replacements, beside Key's list."}
        >
          <input type="checkbox" className="kx-switch" aria-label="Use macOS's text replacements" checked={ac.systemReplacements} onChange={(e) => onChange({ systemReplacements: e.target.checked })} />
        </Row>
      )}
      <div className="kx-settings-row kx-settings-row-wide">
        <div className="kx-spelling-add">
          <input
            className="kx-settings-select"
            placeholder="Replace"
            aria-label="Replace"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              const hit = ac.entries.find((x) => x.from === e.target.value.trim());
              if (hit) setTo(hit.to);
            }}
            spellCheck={false}
            data-no-autocorrect
          />
          <input
            className="kx-settings-select"
            placeholder="With"
            aria-label="With"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), put())}
            spellCheck={false}
            data-no-autocorrect
          />
          <button className="kx-settings-button" disabled={!valid || (existing?.to === to)} onClick={put}>
            {existing ? "Replace" : "Add"}
          </button>
          <button className="kx-settings-button" disabled={!existing} onClick={remove}>
            Delete
          </button>
        </div>
        <ul className="kx-spelling-words kx-spelling-entries" aria-label="AutoCorrect entries">
          {shown.length === 0 && <li className="kx-spelling-empty">{ac.entries.length ? "No entry starts so" : "No entries"}</li>}
          {shown.slice(0, 500).map((e) => (
            <li key={e.from}>
              <button className="kx-spelling-entry" aria-pressed={e.from === typed} onClick={() => (setFrom(e.from), setTo(e.to))}>
                <span>{e.from}</span>
                <Icon name="arrowRight" size={11} />
                <span>{e.to}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="kx-spelling-foot">
          <span>{ac.entries.length} entries</span>
          <button className="kx-settings-button" disabled={isDefault} onClick={() => onChange({ entries: DEFAULT_AUTOCORRECT })}>
            Restore Key's list
          </button>
        </div>
      </div>
    </Group>
  );
}
