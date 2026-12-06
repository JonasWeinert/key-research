// File › Info (egui backstage/pages.rs info + recovery): properties, protection, inspection,
// versions and unsaved-copy recovery.
import { useEffect, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { dialogFor, useEditorState } from "../state/editor";
import { arr, Btn, Check, Choice, engine, errorText, num, obj, str, TextField, useAsync } from "../dialogs/b/kit";
import { ErrorLine, fileInfo, fileName, folderOf, Icon, Page, type FileInfo } from "./shared";

const PROPS: [string, string, string][] = [
  // label, file.info properties key, file.properties param
  ["Title", "title", "title"],
  ["Subject", "subject", "subject"],
  ["Author", "creator", "author"],
  ["Keywords", "keywords", "keywords"],
  ["Category", "category", "category"],
  ["Comments", "description", "comments"],
];

function Properties({ editor, info, reload }: { editor: EditorController; info: FileInfo; reload: () => void }) {
  const props = obj(info.properties);
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(PROPS.map(([, k]) => [k, str(props[k])])));
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Record<string, string>>({});
  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const change = pending.current;
    pending.current = {};
    if (!Object.keys(change).length) return;
    try {
      await engine(editor, "file.properties", change);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => () => void flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (key: string, param: string, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    pending.current[param] = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  };
  const dates: [string, string][] = [
    ["Created", str(props.created)],
    ["Modified", str(props.modified)],
    ["Last modified by", str(props.lastModifiedBy)],
  ].filter(([, v]) => v) as [string, string][];
  const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };
  return (
    <>
      <h2 className="kbs-stack-label" style={{ font: "600 15px/1.3 var(--kx-font-display)", color: "var(--kx-text)", margin: "0 0 10px" }}>Properties</h2>
      <div className="kbs-props">
        {PROPS.map(([label, key, param]) => (
          <label key={key} className="kbs-prop">
            <span>{label}</span>
            <input value={draft[key] ?? ""} placeholder={`Add ${label.toLowerCase()}`} onChange={(e) => edit(key, param, e.target.value)} onBlur={() => void flush().then(reload)} spellCheck={false} />
          </label>
        ))}
      </div>
      <ErrorLine error={error} />
      {dialogFor("customProperties") && (
        <div className="kbs-more">
          <Btn size="small" onClick={() => editor.openDialog("customProperties")}>Advanced Properties…</Btn>
        </div>
      )}
      <h2 className="kbs-stack-label" style={{ font: "600 15px/1.3 var(--kx-font-display)", color: "var(--kx-text)", margin: "24px 0 10px" }}>Statistics</h2>
      <div className="kbs-props">
        {(
          [
            ["Pages", info.pages],
            ["Words", info.words],
            ["Paragraphs", info.paragraphs],
            ["Sections", info.sections],
            ["Comments", info.comments],
          ] as [string, number | undefined][]
        ).map(([label, v]) => (
          <div key={label} className="kbs-prop">
            <span>{label}</span>
            <span>{v == null ? "–" : v.toLocaleString()}</span>
          </div>
        ))}
        {dates.map(([label, v]) => (
          <div key={label} className="kbs-prop">
            <span>{label}</span>
            <span>{label === "Last modified by" ? v : when(v)}</span>
          </div>
        ))}
        <div className="kbs-prop">
          <span>Location</span>
          <span className="kbs-path" title={info.path ?? undefined}>{info.path ? folderOf(info.path) || "/" : "Not saved yet"}</span>
        </div>
      </div>
    </>
  );
}

function Protect({ editor, info, reload, leave }: { editor: EditorController; info: FileInfo; reload: () => void; leave: () => void }) {
  const [form, setForm] = useState<null | { a: string; b: string }>(null);
  const [mode, setMode] = useState("readOnly");
  const [error, setError] = useState<string | null>(null);
  const encrypted = !!info.encrypted;
  const run = async (id: string, params: unknown) => {
    try {
      setError(null);
      await engine(editor, id, params);
      reload();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  return (
    <div className="kbs-tile" data-tone={encrypted ? "on" : undefined}>
      <span><Icon name="lock" size={18} /></span>
      <div>
        <h3>Protect Document</h3>
        <p>{encrypted ? "A password is required to open this document." : "Anyone can open, copy and change any part of this document."}</p>
        {form ? (
          <div className="kdxb-stack" style={{ marginTop: 10, maxWidth: 320 }}>
            <TextField type="password" placeholder="Password" value={form.a} onChange={(a) => setForm({ ...form, a })} autoComplete="new-password" data-autofocus />
            <TextField type="password" placeholder="Reenter password" value={form.b} onChange={(b) => setForm({ ...form, b })} autoComplete="new-password" />
            <span className="kdxb-note" style={{ margin: 0 }}>A lost password can't be recovered. Keep it somewhere safe.</span>
            <div className="kdxb-inline">
              <Btn size="small" onClick={() => setForm(null)}>Cancel</Btn>
              <Btn
                size="small"
                variant="primary"
                disabled={!form.a || form.a !== form.b}
                onClick={() => void run("file.encrypt", { password: form.a }).then((ok) => ok && setForm(null))}
              >
                Encrypt
              </Btn>
            </div>
          </div>
        ) : (
          <div className="kdxb-inline">
            <Btn size="small" onClick={() => setForm({ a: "", b: "" })}>{encrypted ? "Change Password…" : "Encrypt with Password…"}</Btn>
            {encrypted && <Btn size="small" onClick={() => void run("file.encrypt", { password: null })}>Remove Password</Btn>}
            <Btn
              size="small"
              onClick={() => {
                editor.togglePane("restrictEditing", true);
                leave();
              }}
            >
              Restrict Editing…
            </Btn>
          </div>
        )}
        <div className="kdxb-inline">
          <span className="kbs-muted" style={{ fontSize: 12.5 }}>Allow only</span>
          <Choice
            value={mode}
            onChange={setMode}
            options={[
              { value: "readOnly", label: "No changes (Read only)" },
              { value: "comments", label: "Comments" },
              { value: "trackedChanges", label: "Tracked changes" },
            ]}
          />
          <Btn size="small" onClick={() => void run("file.protect", { mode })}>Start Enforcing</Btn>
        </div>
        <ErrorLine error={error} />
      </div>
    </div>
  );
}

const INSPECT: [string, string, (f: Record<string, unknown>) => string | null][] = [
  ["comments", "Comments", (f) => (num(f.comments) ? `${num(f.comments)} comments` : null)],
  ["revisions", "Tracked changes", (f) => (num(f.revisions) ? `${num(f.revisions)} paragraphs with changes` : null)],
  ["properties", "Document properties and personal information", (f) => (f.properties ? "Author and last-modified names" : null)],
  ["hidden", "Hidden text", (f) => (num(f.hiddenCount) ? `${num(f.hiddenCount)} hidden passages` : null)],
  ["headers", "Headers and footers", (f) => (num(f.headers) ? `${num(f.headers)} headers and footers` : null)],
];

function Inspect({ editor, leave, reload }: { editor: EditorController; leave: () => void; reload: () => void }) {
  const [found, setFound] = useState<Record<string, unknown> | null>(null);
  const [remove, setRemove] = useState<string[]>([]);
  const [issues, setIssues] = useState<{ kind: "a11y" | "compat"; items: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const step = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const inspect = () =>
    step(async () => {
      const r = obj(await engine(editor, "file.inspect", {}));
      setFound(obj(r.found ?? r));
      setRemove([]);
      setIssues(null);
    });
  const removeChosen = () =>
    step(async () => {
      const r = obj(await engine(editor, "file.inspect", { remove }));
      setFound(obj(r.found));
      setRemove([]);
      reload();
    });
  const accessibility = () =>
    step(async () => {
      const r = obj(await engine(editor, "file.accessibility"));
      setIssues({ kind: "a11y", items: arr(r.issues).map((i) => (typeof i === "string" ? i : str(obj(i).message ?? obj(i).text ?? obj(i).kind ?? JSON.stringify(i)))) });
      setFound(null);
    });
  const compatibility = () =>
    step(async () => {
      const r = obj(await engine(editor, "file.compatibility"));
      setIssues({ kind: "compat", items: arr<string>(r.issues).map(String) });
      setFound(null);
    });
  const rows = found ? INSPECT.map(([key, label, f]) => ({ key, label, detail: f(found) })).filter((r) => r.detail) : [];
  return (
    <div className="kbs-tile" data-tone={rows.length || issues?.items.length ? "warn" : undefined}>
      <span><Icon name="inspectDocument" size={18} /></span>
      <div>
        <h3>Inspect Document</h3>
        <p>Before sharing this file, check for hidden properties, personal information and content people with disabilities might find hard to read.</p>
        <div className="kdxb-inline">
          <Btn size="small" disabled={busy} onClick={() => void inspect()}>Inspect Document</Btn>
          <Btn size="small" disabled={busy} onClick={() => void accessibility()}>Check Accessibility</Btn>
          <Btn size="small" disabled={busy} onClick={() => void compatibility()}>Check Compatibility</Btn>
        </div>
        {found &&
          (rows.length ? (
            <div className="kdxb-stack" style={{ marginTop: 10 }}>
              {rows.map((r) => (
                <Check
                  key={r.key}
                  checked={remove.includes(r.key)}
                  onChange={(on) => setRemove((list) => (on ? [...list, r.key] : list.filter((k) => k !== r.key)))}
                  label={
                    <>
                      {r.label} <span className="kbs-faint">· {r.detail}</span>
                    </>
                  }
                />
              ))}
              {found.truncated === true && <span className="kdxb-note">Only the first hidden passages are listed.</span>}
              <div className="kdxb-inline" style={{ marginTop: 2 }}>
                <Btn size="small" variant="danger" disabled={busy || !remove.length} onClick={() => void removeChosen()}>Remove Selected</Btn>
              </div>
            </div>
          ) : (
            <p style={{ color: "var(--kx-green)" }}>Nothing found to remove.</p>
          ))}
        {issues &&
          (issues.items.length ? (
            <>
              <ul>
                {issues.items.slice(0, 12).map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
                {issues.items.length > 12 && <li>…and {issues.items.length - 12} more</li>}
              </ul>
              {issues.kind === "a11y" && (
                <div className="kdxb-inline">
                  <Btn
                    size="small"
                    onClick={() => {
                      void engine(editor, "view.accessibilityPane", { value: true }).catch(() => editor.togglePane("accessibility", true));
                      leave();
                    }}
                  >
                    Review in Accessibility Pane
                  </Btn>
                </div>
              )}
            </>
          ) : (
            <p style={{ color: "var(--kx-green)" }}>{issues.kind === "a11y" ? "No accessibility issues found." : "No compatibility issues found."}</p>
          ))}
        <ErrorLine error={error} />
      </div>
    </div>
  );
}

function Versions({ editor, reload }: { editor: EditorController; reload: () => void }) {
  const list = useAsync(() => engine<{ index: number; label: string; date: string }[]>(editor, "file.versions", {}), []);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const act = async (params: unknown) => {
    try {
      setError(null);
      list.set(await engine(editor, "file.versions", params));
      reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const versions = [...(list.data ?? [])].reverse();
  return (
    <div className="kbs-tile">
      <span><Icon name="history" size={18} /></span>
      <div>
        <h3>Version History</h3>
        <p>Keep a snapshot of this document while it is open, and go back to it later.</p>
        <div className="kdxb-inline">
          <TextField value={label} onChange={setLabel} placeholder="Version name" style={{ maxWidth: 220 }} onKeyDown={(e) => e.key === "Enter" && label.trim() && void act({ save: label.trim() }).then(() => setLabel(""))} />
          <Btn size="small" disabled={!label.trim()} onClick={() => void act({ save: label.trim() }).then(() => setLabel(""))}>Save Version</Btn>
        </div>
        {versions.length > 0 && (
          <div className="kbs-versions">
            {versions.map((v) => (
              <div key={v.index} className="kbs-version">
                <span>
                  {v.label} <small>· {new Date(v.date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</small>
                </span>
                {confirm === v.index ? (
                  <>
                    <small>Replaces the document (undo brings it back)</small>
                    <Btn size="small" onClick={() => setConfirm(null)}>Cancel</Btn>
                    <Btn size="small" variant="primary" onClick={() => void act({ restore: v.index }).then(() => setConfirm(null))}>Restore</Btn>
                  </>
                ) : (
                  <Btn size="small" onClick={() => setConfirm(v.index)}>Restore…</Btn>
                )}
              </div>
            ))}
          </div>
        )}
        <ErrorLine error={error ?? list.error} />
      </div>
    </div>
  );
}

interface Recovery {
  enabled: boolean;
  busy: boolean;
  error: string | null;
  documents: { id: string; name: string; savedAt?: string; saved_at?: string }[];
}

export function Recover({ editor, leave }: { editor: EditorController; leave?: () => void }) {
  const state = useAsync(() => engine<Recovery>(editor, "file.recover", {}), []);
  const [discard, setDiscard] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (params: unknown, done?: () => void) => {
    try {
      setError(null);
      state.set(await engine<Recovery>(editor, "file.recover", params));
      done?.();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const r = state.data;
  if (!r || (!r.documents?.length && !r.error)) return null;
  return (
    <div className="kbs-tile" data-tone="warn">
      <span><Icon name="recover" size={18} /></span>
      <div>
        <h3>Recover Unsaved Documents</h3>
        <p>Restore opens an unsaved copy. Your original file stays unchanged.</p>
        <div className="kbs-versions">
          {r.documents.map((d) => (
            <div key={d.id} className="kbs-version">
              <span>
                {d.name} <small>· {str(d.savedAt ?? d.saved_at)}</small>
              </span>
              {discard === d.id ? (
                <>
                  <small>Deletes this copy for good</small>
                  <Btn size="small" onClick={() => setDiscard(null)}>Keep</Btn>
                  <Btn size="small" variant="danger" disabled={r.busy} onClick={() => void act({ discard: d.id }, () => setDiscard(null))}>Discard</Btn>
                </>
              ) : (
                <>
                  <Btn size="small" disabled={r.busy} onClick={() => setDiscard(d.id)}>Discard…</Btn>
                  <Btn size="small" variant="primary" disabled={r.busy} onClick={() => void act({ restore: d.id }, leave)}>Restore</Btn>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="kdxb-inline">
          <Btn size="small" disabled={r.busy} onClick={() => void act({ refresh: true })}>Refresh</Btn>
        </div>
        <ErrorLine error={error ?? r.error} />
      </div>
    </div>
  );
}

function Rename({ editor, info, reload }: { editor: EditorController; info: FileInfo; reload: () => void }) {
  const title = useEditorState((s) => s.title);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = async () => {
    if (name == null) return;
    const v = name.trim();
    setName(null);
    if (!v || v === title) return;
    try {
      await engine(editor, "file.rename", { name: v });
      setError(null);
      reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div style={{ margin: "-14px 0 24px" }}>
      {name == null ? (
        <button type="button" className="kdxb-btn" data-variant="ghost" style={{ padding: 0, color: "var(--kx-text-2)", gap: 6 }} onClick={() => setName(title)} title="Rename document">
          <span style={{ color: "var(--kx-text)", fontWeight: 500 }}>{info.path ? fileName(info.path) : title}</span>
          {info.path && <span className="kbs-faint">{folderOf(info.path)}</span>}
          <Icon name="pen" size={12} />
        </button>
      ) : (
        <TextField
          value={name}
          onChange={setName}
          style={{ maxWidth: 360 }}
          autoFocus
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape") (e.stopPropagation(), setName(null));
          }}
        />
      )}
      <ErrorLine error={error} />
    </div>
  );
}

export function InfoPage({ editor, leave }: { editor: EditorController; leave: () => void }) {
  const rev = useEditorState((s) => s.rev);
  const info = useAsync(() => fileInfo(editor), []);
  const reload = info.reload;
  // Statistics follow edits made while File shows (an agent, a restore).
  useEffect(() => {
    if (info.data) reload();
  }, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page title="Info">
      {info.data && <Rename editor={editor} info={info.data} reload={reload} />}
      <ErrorLine error={info.error} />
      {info.data && (
        <div className="kbs-info">
          <div>
            <Recover editor={editor} leave={leave} />
            <div style={{ height: 12 }} />
            <Protect editor={editor} info={info.data} reload={reload} leave={leave} />
            <div style={{ height: 12 }} />
            <Inspect editor={editor} leave={leave} reload={reload} />
            <div style={{ height: 12 }} />
            <Versions editor={editor} reload={reload} />
          </div>
          <div>
            <Properties editor={editor} info={info.data} reload={reload} />
          </div>
        </div>
      )}
    </Page>
  );
}
