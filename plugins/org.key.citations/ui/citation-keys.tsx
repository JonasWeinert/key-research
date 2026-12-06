// Citation keys in the UI (org.key.citations): the row in a source's details (edit, copy, pin,
// regenerate) and the Settings section for the key pattern. The store makes and keeps the keys
// (key-store citation_keys.rs, key-biblio). Automatic exports are org.key.bibtex's.
import { useEffect, useState, type ComponentType } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import "./biblio.css";
import { ActionMark } from "../../../apps/key-office/apps/key/src/renderer/motion";

interface KeyInfo {
  key?: string | null;
  pinned: boolean;
  provisional: boolean;
}

/** Quick copy through the host (the same writers as export). */
export async function copyCitation(workspaceId: string | undefined, ids: string[], format: "bibtex" | "biblatex" | "ris" | "csl-json" | "pandoc" | "latex") {
  const text = await libraryAction("library.bibliography.copy", { workspaceId: workspaceId!, ids, format });
  await navigator.clipboard.writeText(text);
  return text;
}

/** `org.key.citations.keys`: a source's citation key row, for the library's source page. */
export interface CitationKeysSeam {
  CitationKeyRow: ComponentType<{ invoke: Invoke; workspaceId?: string; source: Source; onChanged: () => void }>;
}

export function CitationKeyRow({ invoke, workspaceId, source, onChanged }: { invoke: Invoke; workspaceId?: string; source: Source; onChanged: () => void }) {
  const key = source.citationKey ?? "";
  const pinned = !!(source as Source & { citationKeyPinned?: boolean }).citationKeyPinned;
  const [draft, setDraft] = useState(key);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setDraft(key), [key]);
  const run = async (call: (workspaceId: string) => Promise<unknown>) => {
    setError("");
    try {
      await call(workspaceId!);
      onChanged();
      libraryChanged();
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      setDraft(key);
    }
  };
  return (
    <div className="kx-field-row" data-field="citationKey">
      <span>Citation key</span>
      <span className="kx-citekey">
        <input
          aria-label="Citation key"
          value={draft}
          placeholder="—"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft.trim() && draft.trim() !== key && void run((workspaceId) => libraryAction("library.citationKey.set", { workspaceId, id: source.id, key: draft.trim(), pinned: true }))}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(key);
              e.currentTarget.blur();
            }
          }}
        />
        <button
          type="button"
          title={copied ? "Copied" : "Copy as [@key]"}
          aria-label="Copy citation key"
          disabled={!key}
          onClick={() =>
            void navigator.clipboard.writeText(`[@${key}]`).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            })
          }
        >
          {copied ? <ActionMark kind="copied" size={12} /> : <Icon name="copy" size={12} />}
        </button>
        <button
          type="button"
          aria-pressed={pinned}
          title={pinned ? "Pinned: kept as it is. Click to let Key update it." : "Pin the key so it never changes"}
          aria-label={pinned ? "Unpin citation key" : "Pin citation key"}
          onClick={() => void run((workspaceId) => libraryAction("library.citationKey.pin", { workspaceId, id: source.id, pinned: !pinned }))}
        >
          <Icon name="pin" size={12} filled={pinned} />
        </button>
        <button type="button" title="Generate the key again from the pattern" aria-label="Regenerate citation key" onClick={() => void run((workspaceId) => libraryAction("library.citationKey.regenerate", { workspaceId, ids: [source.id] }))}>
          <Icon name="retry" size={12} />
        </button>
      </span>
      {error && <span className="kx-citekey-error" role="alert">{error}</span>}
    </div>
  );
}

/** Workspace Settings › Citations & export. */
/** For one workspace (Workspace Settings keys it by workspace, so state starts fresh). */
export function CitationKeySettings({ invoke, workspaceId }: { invoke: Invoke; workspaceId?: string }) {
  const [pattern, setPattern] = useState("");
  const [saved, setSaved] = useState("");
  const [fallback, setFallback] = useState("auth.lower + year");
  const [preview, setPreview] = useState<{ valid: boolean; error?: string | null; examples: [string, string][] }>();
  const [note, setNote] = useState("");
  const load = () => {
    if (!workspaceId) return;
    void libraryAction("library.citationKey.pattern", { workspaceId }).then((p) => {
      setPattern(p.pattern);
      setSaved(p.pattern);
      setFallback(p.default);
    });
  };
  useEffect(load, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!workspaceId || !pattern) return;
    const timer = setTimeout(() => void libraryAction("library.citationKey.preview", { workspaceId, pattern }).then((p) => setPreview(p as typeof preview)), 200);
    return () => clearTimeout(timer);
  }, [pattern, workspaceId]);
  const apply = async (regenerate: boolean) => {
    const result = await libraryAction("library.citationKey.setPattern", { workspaceId: workspaceId!, pattern, regenerate });
    setSaved(pattern);
    setNote(regenerate ? `${(result.changed ?? 0).toLocaleString()} keys generated again; pinned keys were kept.` : "New sources get keys from this pattern.");
    libraryChanged();
  };
  return (
    <>
      <Group
        title="Citation keys"
        help="settings.keys.what"
        intro="settings.keys.pattern"
        footer={
          <>
            Fields: <code>auth</code>, <code>authors(n)</code>, <code>authorsetal(n)</code>, <code>year</code>, <code>shorttitle(n)</code>, <code>veryshorttitle</code>, <code>title</code>, <code>"text"</code>, joined with <code>+</code>. Modifiers:{" "}
            <code>.lower</code>, <code>.upper</code>, <code>.capitalize</code>, <code>.raw</code> (keep accents), <code>.substring(1,3)</code>. A taken key gets a, b, c… Keys stay as they are when details change; pinned keys and keys from imported files never change.
          </>
        }
      >
        <Row label="Pattern" detail={preview && !preview.valid ? <span className="kx-citekey-error">{preview.error}</span> : preview?.examples.length ? (
              <span className="kx-citekey-examples">
                {preview.examples.slice(0, 3).map(([title, key]) => (
                  <span key={title}>
                    <code>{key}</code> {title}
                  </span>
                ))}
              </span>
            ) : undefined}>
          <input className="kx-settings-select kx-citekey-pattern" aria-label="Citation key pattern" value={pattern} placeholder={fallback} spellCheck={false} onChange={(e) => setPattern(e.target.value)} />
        </Row>
        <Row label="Apply" detail={note || "Regenerating changes every key that is not pinned."}>
          <button className="kx-settings-button" disabled={!preview?.valid || pattern === saved} onClick={() => void apply(false)}>
            Use for new sources
          </button>
          <button className="kx-settings-button" disabled={!preview?.valid} onClick={() => window.confirm("Generate every unpinned citation key again from this pattern? Documents citing the old keys would need updating.") && void apply(true)}>
            Regenerate keys…
          </button>
        </Row>
      </Group>
    </>
  );
}
