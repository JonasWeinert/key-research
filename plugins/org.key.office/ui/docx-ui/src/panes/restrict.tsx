// Restrict Editing pane (egui restrict_pane.rs): 1. formatting restrictions (allowed styles),
// 2. editing restrictions (mode, exceptions for everyone), 3. start enforcement with an optional
// password; on a protected document: what is allowed, Find Next Editable Region, Stop Protection.
import { useEffect, useMemo, useState } from "react";
import type { EditorController } from "../state/editor";
import { registerUiCommand, useEditorState } from "../state/editor";
import { engine, errorText, noSettings, query } from "../dialogs/b/kit";
import { Notice, PaneButton, PaneSection, pane, read, useLive } from "./kit";

interface Protection {
  protection: string | null;
  formatting: boolean;
  password: boolean;
  lockedStyles: string[];
  exceptions: number;
  regions: { start: unknown; end: unknown }[];
  formFields: number;
}
interface StyleRow {
  id: string;
  name: string;
  type: string;
  hidden?: boolean;
}

const MODES: [string, string][] = [
  ["readOnly", "No changes (read only)"],
  ["trackedChanges", "Tracked changes"],
  ["comments", "Comments"],
  ["forms", "Filling in forms"],
];
const WHAT: Record<string, string> = {
  readOnly: "The document is read only, except for regions marked editable.",
  comments: "Only comments can be added, except in regions marked editable.",
  trackedChanges: "Every change is recorded as a tracked change.",
  forms: "Only form fields can be filled in.",
};

function Restrict({ editor }: { editor: EditorController }) {
  // The host's `protection.state` query (engine `protect::state`); else `review.restrict` with
  // nothing to change, which reports the same state.
  const state = useLive(editor, () => query<Protection>(editor, "protection.state").catch(() => read<Protection>(editor, "review.restrict", {})));
  const styles = useLive(editor, () => read<StyleRow[]>(editor, "styles.manage", { sort: "alphabetical" }));
  const listed = useMemo(() => (styles.data ?? []).filter((s) => (s.type === "paragraph" || s.type === "character" || s.type === "linked") && !s.hidden).sort((a, b) => a.name.localeCompare(b.name)), [styles.data]);
  const [formatting, setFormatting] = useState(false);
  const [showStyles, setShowStyles] = useState(false);
  const [allowed, setAllowed] = useState<Set<string> | null>(null);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState("readOnly");
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const collapsed = useEditorState((s) => s.selection.collapsed);
  const [regionAt, setRegionAt] = useState(0);
  useEffect(() => {
    if (allowed || !state.data || !styles.data) return;
    const locked = new Set(state.data.lockedStyles);
    setAllowed(new Set(listed.filter((s) => !locked.has(s.id)).map((s) => s.id)));
  }, [allowed, state.data, styles.data, listed]);

  const run = async (params: unknown): Promise<boolean> => {
    try {
      await engine(editor, "review.restrict", params);
      setMessage("");
      state.reload();
      return true;
    } catch (e) {
      const t = errorText(e);
      setMessage(/unsupported/i.test(t) && /password/i.test(t) ? "This password type isn't supported." : t);
      return false;
    }
  };
  const clearPasswords = () => {
    setPassword("");
    setConfirm("");
  };

  if (state.error) return <Notice tone="bad">{state.error}</Notice>;
  const st = state.data;
  if (!st) return null;

  if (st.protection) {
    const what = WHAT[st.protection] ?? "Only the allowed styles can be applied.";
    const stop = async () => {
      if (await run({ stop: true, password })) setAsking(false);
      clearPasswords();
    };
    return (
      <div>
        <Notice tone="warn">Editing in this document is restricted.</Notice>
        <p style={{ margin: "0 4px 10px" }}>{what}</p>
        {(st.regions.length > 0 || st.formFields > 0) && (
          <div className="kdxp-actions" style={{ marginBottom: 10 }}>
            <PaneButton
              onClick={async () => {
                // Steps through the editable regions in order, then the form fields.
                const regions = st.regions;
                if (regions.length) {
                  const r = regions[regionAt % regions.length]!;
                  setRegionAt(regionAt + 1);
                  await engine(editor, "select.range", { anchor: r.start, focus: r.end }).catch(() => {});
                } else await engine(editor, "fields.next").catch(() => {});
              }}
            >
              Find Next Editable Region
            </PaneButton>
          </div>
        )}
        {!asking ? (
          <PaneButton variant="primary" onClick={() => (st.password ? (setAsking(true), setMessage("")) : void stop())}>
            Stop Protection
          </PaneButton>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void stop();
            }}
          >
            <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>Type the password to stop the protection.</p>
            <label className="kdxp-field">
              <span>Password</span>
              <input className="kdxp-text" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </label>
            <div className="kdxp-actions">
              <PaneButton type="submit" variant="primary">
                OK
              </PaneButton>
              <PaneButton onClick={() => (setAsking(false), clearPasswords())}>Cancel</PaneButton>
            </div>
          </form>
        )}
        {message && <Notice tone="bad">{message}</Notice>}
      </div>
    );
  }

  const exceptionMode = editing && (mode === "readOnly" || mode === "comments");
  const start = async () => {
    if (password !== confirm) {
      setMessage("The passwords don't match.");
      setConfirm("");
      return;
    }
    const p: Record<string, unknown> = { mode: editing ? mode : "none", formatting, password };
    if (formatting) p.lockedStyles = listed.filter((s) => !allowed?.has(s.id)).map((s) => s.id);
    if (await run(p)) setAsking(false);
    clearPasswords();
  };
  return (
    <div>
      <PaneSection title="1. Formatting restrictions">
        <label className="kdxp-check">
          <input type="checkbox" checked={formatting} onChange={(e) => setFormatting(e.target.checked)} />
          <span>Limit formatting to a selection of styles</span>
        </label>
        {formatting && (
          <div className="kdxp-actions">
            <PaneButton aria-pressed={showStyles} onClick={() => setShowStyles(!showStyles)}>
              Settings…
            </PaneButton>
          </div>
        )}
        {formatting && showStyles && (
          <div style={{ marginTop: 8 }}>
            <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>Checked styles are allowed:</p>
            <div className="kdxp-actions" style={{ margin: "0 0 6px" }}>
              <PaneButton onClick={() => setAllowed(new Set(listed.map((s) => s.id)))}>All</PaneButton>
              <PaneButton onClick={() => setAllowed(new Set())}>None</PaneButton>
            </div>
            <div className="kdxp-card" style={{ maxHeight: 220, overflowY: "auto", padding: "4px 8px" }}>
              {listed.map((s) => (
                <label key={s.id} className="kdxp-check">
                  <input
                    type="checkbox"
                    checked={!!allowed?.has(s.id)}
                    onChange={(e) => {
                      const n = new Set(allowed ?? []);
                      if (e.target.checked) n.add(s.id);
                      else n.delete(s.id);
                      setAllowed(n);
                    }}
                  />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </PaneSection>
      <PaneSection title="2. Editing restrictions">
        <label className="kdxp-check">
          <input type="checkbox" checked={editing} onChange={(e) => setEditing(e.target.checked)} />
          <span>Only allow this kind of editing:</span>
        </label>
        <select className="kdxp-select" style={{ margin: "6px 0 0 22px" }} disabled={!editing} value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Only allow this kind of editing">
          {MODES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        {exceptionMode && (
          <div style={{ margin: "10px 0 0" }}>
            <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>Exceptions (optional): select text, then tick who can still edit it.</p>
            <div className="kdxp-actions">
              <PaneButton disabled={collapsed} onClick={() => void run({ exception: "add" })}>
                Everyone Can Edit Selection
              </PaneButton>
              <PaneButton disabled={!st.exceptions} onClick={() => void run({ exception: "remove" })}>
                Remove in Selection
              </PaneButton>
            </div>
            {st.exceptions > 0 && (
              <div className="kdxp-actions">
                <span style={{ alignSelf: "center", color: "var(--kx-text-3)" }}>{st.exceptions} exception{st.exceptions === 1 ? "" : "s"}</span>
                <PaneButton onClick={() => void run({ exception: "removeAll" })}>Remove All Exceptions</PaneButton>
              </div>
            )}
          </div>
        )}
      </PaneSection>
      <PaneSection title="3. Start enforcement">
        {!asking ? (
          <PaneButton variant="primary" disabled={!formatting && !editing} onClick={() => (setAsking(true), setMessage(""))}>
            Yes, Start Enforcing Protection
          </PaneButton>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void start();
            }}
          >
            <p style={{ margin: "0 4px 6px", color: "var(--kx-text-2)" }}>The password is optional; without it anyone can stop the protection.</p>
            <label className="kdxp-field">
              <span>New password (optional)</span>
              <input className="kdxp-text" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </label>
            <label className="kdxp-field">
              <span>Confirm password</span>
              <input className="kdxp-text" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </label>
            <div className="kdxp-actions">
              <PaneButton type="submit" variant="primary">
                OK
              </PaneButton>
              <PaneButton onClick={() => (setAsking(false), clearPasswords())}>Cancel</PaneButton>
            </div>
          </form>
        )}
      </PaneSection>
      {message && <Notice tone="bad">{message}</Notice>}
    </div>
  );
}

pane({ id: "restrictEditing", title: "Restrict Editing", side: "right", width: 270, component: Restrict });
// Review › Restrict Editing and File › Info › Protect without settings show the pane (egui input_dialog).
for (const id of ["review.restrict", "file.protect"]) {
  registerUiCommand(id, async (editor, params) => {
    if (noSettings(params)) editor.togglePane("restrictEditing", true);
    else await engine(editor, id, params);
  });
}
