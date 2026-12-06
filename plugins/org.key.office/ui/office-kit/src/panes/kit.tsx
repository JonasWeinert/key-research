// Pane building blocks and the registry glue: which engine view flag shows which pane, and the
// small rows, cards and fields pane bodies are made of.
import "./panes.css";
import { useEffect, useState, type ReactNode } from "react";
import type { EditorController, PaneDefinition } from "../state/editor";
import { kitRegistry, type EditorRegistry } from "../state/editor";
import { engine } from "../dialogs/form";
import { InlineIcon as Icon, type AppIconName, type IconName } from "../icons";

export interface PaneSpec extends PaneDefinition {
  /** Engine command whose `checked` state (and `{value}` param) shows the pane. */
  toggle?: string;
  /** Default width in px. */
  width?: number;
}

/** Registers a pane (in `registry`, the editor kind's) and the `ui.*` toggle that shows it. */
export function pane(spec: PaneSpec, registry: EditorRegistry = kitRegistry): void {
  registry.registerPane(spec);
  if (spec.toggle) {
    const command = spec.toggle;
    // The ribbon's toggle runs the engine command, then shows or hides the pane from its answer.
    registry.registerUiCommand(command, async (editor, params) => {
      const v = await engine<unknown>(editor, command, params);
      const on = readOn(v) ?? readOn(editor.state.commands[command]?.checked) ?? !editor.state.panes.includes(spec.id);
      editor.togglePane(spec.id, on);
    });
  }
}
export function paneSpec(editor: EditorController, id: string): PaneSpec | undefined {
  return editor.registry.paneFor(id);
}
export function paneSpecs(editor: EditorController): PaneSpec[] {
  return editor.registry.registeredPanes();
}
function readOn(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v && typeof v === "object" && typeof (v as { value?: unknown }).value === "boolean") return (v as { value: boolean }).value;
  return undefined;
}

/** Closes a pane the way its engine flag expects (so the ribbon toggle stays in step). */
export async function closePane(editor: EditorController, id: string): Promise<void> {
  const spec = paneSpec(editor, id);
  editor.togglePane(id, false);
  if (spec?.toggle) {
    try {
      await engine(editor, spec.toggle, { value: false });
    } catch {
      /* the pane is closed either way */
    }
  }
}

const editorHooks = new Map<EditorRegistry, ((editor: EditorController) => () => void)[]>();
/** Runs `hook` for each editor of `registry`'s kind a pane column shows (UI requests panes answer, listeners). */
export function onEditor(hook: (editor: EditorController) => () => void, registry: EditorRegistry = kitRegistry): void {
  editorHooks.set(registry, [...(editorHooks.get(registry) ?? []), hook]);
}
function hooksFor(registry: EditorRegistry | undefined): ((editor: EditorController) => () => void)[] {
  return registry ? [...hooksFor(registry.parent), ...(editorHooks.get(registry) ?? [])] : [];
}

/** Keeps open panes in step with engine view flags that change without the ribbon (shortcuts, agents). */
export function syncPanes(editor: EditorController): () => void {
  const toggles = paneSpecs(editor).filter((s) => s.toggle);
  const apply = (commands: Record<string, { checked?: boolean }> | undefined, navigation?: boolean) => {
    for (const s of toggles) {
      const checked = commands?.[s.toggle!]?.checked;
      if (typeof checked === "boolean") editor.togglePane(s.id, checked);
    }
    if (typeof navigation === "boolean") editor.togglePane("navigation", navigation);
  };
  apply(editor.state.commands, editor.state.view.navigationPane);
  void editor.refreshStates(toggles.map((s) => s.toggle!)).then(() => apply(editor.state.commands)).catch(() => {});
  const offs = hooksFor(editor.registry).map((h) => h(editor));
  const off = editor.onPatch((patch) => apply(patch.commands, patch.view?.navigationPane));
  return () => {
    off();
    for (const o of offs) o();
  };
}

// ── body blocks ─────────────────────────────────────────────────────────

export function PaneSection({ title, count, aside, children }: { title?: ReactNode; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="kdxp-section">
      {(title || aside) && (
        <h4>
          <span>
            {title} {count != null && <span className="kdxp-count">{count}</span>}
          </span>
          {aside}
        </h4>
      )}
      {children}
    </section>
  );
}

export function PaneButton({ variant, ...rest }: React.ComponentPropsWithoutRef<"button"> & { variant?: "primary" | "danger" }) {
  return <button type="button" className="kdxp-btn" data-variant={variant} {...rest} />;
}

export function IconButton({ label, children, ...rest }: React.ComponentPropsWithoutRef<"button"> & { label: string }) {
  return (
    <button type="button" className="kdxp-icon" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Notice({ tone, children }: { tone?: "good" | "bad" | "warn"; children: ReactNode }) {
  return (
    <div className="kdxp-notice" data-tone={tone} role={tone === "bad" ? "alert" : undefined}>
      {children}
    </div>
  );
}

export function Placeholder({ children }: { children: ReactNode }) {
  return <p className="kdxp-placeholder">{children}</p>;
}

export function SearchBox({ value, onChange, placeholder, autoFocus, onKeyDown, inputRef }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void; inputRef?: React.Ref<HTMLInputElement> }) {
  return (
    <label className="kdxp-search">
      <Icon name="search" size={12} />
      <input ref={inputRef} type="text" value={value} placeholder={placeholder} autoFocus={autoFocus} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} spellCheck={false} />
      {value && (
        <button type="button" className="kdxp-icon" aria-label="Clear" onClick={() => onChange("")} style={{ width: 16, height: 16 }}>
          <Glyph name="close" size={8} />
        </button>
      )}
    </label>
  );
}

export function PaneTabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="kdxp-tabs" role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** An icon at the size panes use beside small text (12px): the editor's set, and the app's icons by name. */
export function Glyph({ name, size = 12 }: { name: IconName | AppIconName; size?: number }) {
  return <Icon name={name} size={size} />;
}

/** Re-runs `load` on mount and whenever the document changes (debounced), for lists that follow it. */
export function useLive<T>(editor: EditorController, load: () => Promise<T>, deps: unknown[] = [], delay = 250) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    load().then(
      (d) => live && (setData(d), setError(null)),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRev = editor.state.rev;
    const off = editor.onPatch((patch) => {
      if (patch.rev === lastRev && !patch.changedPages) return;
      lastRev = patch.rev;
      clearTimeout(timer);
      timer = setTimeout(() => setTick((t) => t + 1), delay);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [editor, delay]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}

/** Reads a pure engine command through the host's read-only `query` (selection and view kept, no
 *  UI requests); falls back to running it when the host refuses (not pure, older host). */
export async function read<T>(editor: EditorController, id: string, params?: unknown): Promise<T> {
  try {
    return (await editor.client.run("query", { doc: editor.state.doc, name: id, params: params ?? {} })) as T;
  } catch {
    const { value } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
    return value as T;
  }
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export function when(date: unknown): string {
  if (typeof date !== "string" || !date) return "";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
