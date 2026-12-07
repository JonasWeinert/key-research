// The workspace's part of Settings: what belongs to one workspace (its name and folder, sources,
// highlight colours, reference managers, indexing, citations, exports, file names, history,
// feeds), in the same frame as Key's part. Every value here is stored in that workspace's own
// library; where Key's part holds a default (citation style, lookups) the workspace uses it
// until it chooses its own.
import { Fragment, useEffect, useState } from "react";
import { Icon } from "./icons";
import { useLibraryStatus } from "./status-poll";
import { PaletteEditor } from "@key-reader/ui/PaletteEditor";
import { ActivityPanel, olderSources } from "./contributions/search";
import { bridge, type AppInfo, type AppSettings, type Invoke, type WorkspaceSummary } from "./library-api";
import { Group, Overridable, Row, SettingsFrame } from "./Settings";
import { contributedSettingsPage, contributedSettingsSections, settingsGroups, settingsSections, settingsSectionsPoint, openKeySettings, type WorkspaceSettingsSection } from "./settings-catalog";
import { useContributionPoint } from "./contributions/registry";
import { workspaceSettings, type BatteryMode, type WorkspaceSettingsPatch, type WorkspaceSettingsState } from "./workspace-settings-api";
import { WORKSPACE_COLORS, WORKSPACE_ICONS } from "./WorkspaceSwitcher";
import { libraryAction } from "./actions-library";
import { workspaceAction } from "./actions-workspace";
import { shellUi } from "./actions-shell";
import { useSeam } from "./contributions/seams";
import { usePdfFinder } from "./pdf-finder";
import type { MetadataLookups } from "../../../../../../plugins/org.key.metadata/ui/api";
import { Waiting } from "./motion";
import { steadyCount } from "./steady-count";

/** Bulk indexing on battery: what each choice does, in plain words. */
const BATTERY_MODES: [BatteryMode, string, string][] = [
  ["low", "Pause when the battery is low", "Pauses below 30% battery and in Low Power Mode. What you open is still indexed."],
  ["battery", "Pause on battery", "Waits until this Mac is plugged in. What you open is still indexed."],
  ["never", "Keep indexing", "Indexes on battery too, which uses more power."],
];

const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");

/** The workspace's settings from its host, and a way to change them. */
/** A workspace's own settings and the app's, and a way to change its own (org.key.citations'
 *  Citation style section uses it too). */
export function useWorkspaceSettings(invoke: Invoke, workspaceId: string) {
  const [state, setState] = useState<WorkspaceSettingsState>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setState(undefined);
    void workspaceSettings(workspaceId)
      .then((s) => live && setState(s))
      .catch((e) => live && setError(String(e).replace(/^Error: /, "")));
    return () => {
      live = false;
    };
  }, [invoke, workspaceId]);
  const patch = async (change: WorkspaceSettingsPatch) => {
    setError("");
    // The control answers at once; the host's answer replaces this.
    setState((s) => {
      if (!s) return s;
      const app = s.app as Record<string, unknown>;
      const effective = { ...s.effective } as Record<string, unknown>;
      for (const [key, value] of Object.entries(change)) effective[key] = value ?? app[key];
      return { ...s, own: { ...s.own, ...change }, effective: effective as WorkspaceSettingsState["effective"] };
    });
    try {
      setState(await workspaceSettings(workspaceId, change));
      // Open notes render their citations again in the workspace's style.
      if ("citationStyle" in change || "citationLocale" in change) window.dispatchEvent(new Event("key:citation-style-changed"));
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    }
  };
  return { state, patch, error };
}

export interface WorkspaceSettingsProps {
  section: WorkspaceSettingsSection;
  onSection: (section: WorkspaceSettingsSection) => void;
  /** The workspace being changed (the window's own unless another was picked). */
  workspaceId: string;
  onWorkspace: (workspaceId: string) => void;
  invoke: Invoke;
  workspaces: WorkspaceSummary[];
  settings: AppSettings;
  info: AppInfo;
  onSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onWorkspacesChanged: () => void;
  /** After Remove from Key: the workspace the window now shows. */
  onRemoved: (shown: string) => void;
  /** All workspaces › Open: shows that workspace in the window. */
  onOpenLibrary?: (workspaceId: string) => void;
}

/** The pages of the workspace's part of Settings, without the frame. */
export function WorkspaceSettingsPages({ section, workspaceId, onWorkspace, invoke, workspaces, settings, info, onSettings, onClose, onWorkspacesChanged, onRemoved, onOpenLibrary }: WorkspaceSettingsProps) {
  const workspace = workspaces.find((w) => w.id === workspaceId) ?? workspaces[0];
  const ws = useWorkspaceSettings(invoke, workspace?.id ?? "");
  useContributionPoint(settingsSectionsPoint);
  if (!workspace) return null;
  const id = workspace.id;
  const current = settingsSections("workspace").some((s) => s.id === section) ? section : "workspace";
  const cx = { workspaces, workspaceId: id, invoke, info, settings, onSettings, onWorkspace, onWorkspacesChanged, workspaceSettings: ws, onClose };
  const sections = (page: string) => contributedSettingsSections("workspace", page).map(({ id: key, render }) => <Fragment key={key}>{render(cx)}</Fragment>);
  return (
    <div key={id} className="kx-settings-workspace" data-workspace={id}>
      {ws.error && (
        <p className="kx-settings-footnote kx-cite-error" role="alert">
          {ws.error}
        </p>
      )}
      {current === "workspace" && <General invoke={invoke} workspace={workspace} ws={ws} onClose={onClose} onChanged={onWorkspacesChanged} onRemoved={onRemoved} />}
      {/* Sources: looking a new source up and finding its PDF, then the library's groups
          (org.key.library): where new sources go, tags and possible duplicate people. */}
      {current === "sources" && <WhenAdded invoke={invoke} workspaceId={id} ws={ws} />}
      {current === "sources" && sections("sources")}
      {current === "highlights" && (
        <Group title="Highlight colours" footer="With text selected, press a colour's key to highlight in it. Highlights in a colour you remove keep that colour. To change the colour of existing highlights, select them in the Highlights view and choose Recolour.">
          <div className="kx-settings-row kx-settings-row-wide">
            <PaletteEditor workspaceId={id} />
          </div>
        </Group>
      )}
      {/* Reference managers (org.key.zotero, org.key.endnote, org.key.bibtex): Zotero, then the
          others this workspace follows, each showing nothing until one is set up. */}
      {current === "zotero" && sections("zotero")}
      {current === "indexing" && <Indexing invoke={invoke} workspaceId={id} ws={ws} />}
      {/* The citation style and citation keys (org.key.citations). */}
      {current === "citations" && sections("citations")}
      {/* Pages plugin packages draw (Export from its sections, the library's Files and History,
          org.key.feeds's Feeds & alerts). */}
      {contributedSettingsPage("workspace", current)?.(cx)}
      {current === "workspaces" && <Workspaces invoke={invoke} workspaces={workspaces} current={id} onWorkspace={onWorkspace} onOpenLibrary={onOpenLibrary} onChanged={onWorkspacesChanged} />}
    </div>
  );
}

/** Settings at one of a workspace's pages, in the frame. Key's pages are listed too; choosing one
 *  asks the window for it (`openKeySettings`). The app draws both parts in one frame with
 *  SettingsView. */
export default function WorkspaceSettings(props: WorkspaceSettingsProps) {
  const workspace = props.workspaces.find((w) => w.id === props.workspaceId) ?? props.workspaces[0];
  if (!workspace) return null;
  const section = settingsSections("workspace").some((s) => s.id === props.section) ? props.section : "workspace";
  return (
    <SettingsFrame
      place={{ window: "workspace", section }}
      onPlace={(place) => (place.window === "workspace" ? props.onSection(place.section as WorkspaceSettingsSection) : openKeySettings(place.section as never))}
      workspaces={props.workspaces}
      workspaceId={workspace.id}
      onWorkspace={props.onWorkspace}
      onClose={props.onClose}
    >
      <WorkspaceSettingsPages {...props} section={section} />
    </SettingsFrame>
  );
}

type Ws = ReturnType<typeof useWorkspaceSettings>;

function General({ invoke, workspace, ws, onClose, onChanged, onRemoved }: { invoke: Invoke; workspace: WorkspaceSummary; ws: Ws; onClose: () => void; onChanged: () => void; onRemoved: (shown: string) => void }) {
  const [name, setName] = useState(workspace.name);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  useEffect(() => setName(workspace.name), [workspace.name]);
  const rename = async () => {
    const next = name.trim();
    if (!next || next === workspace.name) return setName(workspace.name);
    setError("");
    try {
      await workspaceAction("workspace.rename", { workspaceId: workspace.id, name: next });
      onChanged();
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    }
  };
  const [moveError, setMoveError] = useState("");
  const look = async (icon: string, color: string) => {
    setError("");
    try {
      await workspaceAction("workspace.appearance.set", { workspaceId: workspace.id, icon, color });
      onChanged();
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    }
  };
  const icon = workspace.icon || "";
  const color = workspace.color || WORKSPACE_COLORS[0];
  const remove = async () => {
    if (!window.confirm(`Remove “${workspace.name}” from Key?\n\nIts folder and every file in it stay on this Mac. Add the folder again to bring it back.`)) return;
    setRemoving(true);
    setError("");
    try {
      const result = await bridge().removeWorkspace?.(workspace.id);
      onChanged();
      if (result) onRemoved(result.workspaceId);
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
    } finally {
      setRemoving(false);
    }
  };
  return (
    <>
      <Group title="Workspace">
        <Row label="Name">
          <input
            className="kx-settings-select"
            aria-label="Workspace name"
            value={name}
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape" && name !== workspace.name) {
                e.stopPropagation();
                setName(workspace.name);
              }
            }}
          />
        </Row>
        <Row label="Icon">
          <span className="kx-settings-swatches" role="radiogroup" aria-label="Workspace icon">
            {WORKSPACE_ICONS.map((i) => (
              <button key={i} role="radio" aria-checked={i === workspace.icon} aria-label={i} onClick={() => void look(i, color)}>
                {i}
              </button>
            ))}
          </span>
        </Row>
        <Row label="Colour">
          <span className="kx-settings-swatches" role="radiogroup" aria-label="Workspace colour">
            {WORKSPACE_COLORS.map((c) => (
              <button key={c} role="radio" aria-checked={c === color} aria-label={c} className="kx-settings-colour" style={{ background: c }} onClick={() => void look(icon, c)} />
            ))}
          </span>
        </Row>
      </Group>
      <Group title="Location" footer="Move takes the folder and everything in it to another place on the same disk. Its tabs close and reopen.">
        <Row label="Folder" path detail={home(workspace.root)}>
          <button className="kx-settings-button" onClick={() => void shellUi.revealPath(workspace.root)}>
            Show in Finder
          </button>
          <button
            className="kx-settings-button"
            onClick={() =>
              void bridge()
                .moveWorkspace(workspace.id)
                .then((moved) => moved && onChanged())
                .catch((e: unknown) => setMoveError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")))
            }
          >
            Move…
          </button>
        </Row>
        {moveError && <p className="kx-settings-footnote kx-cite-error" role="alert">{moveError}</p>}
      </Group>
      {/* What plugins add to General. */}
      {contributedSettingsSections("workspace", "workspace").map(({ id: key, render }) => <Fragment key={key}>{render({ workspaces: [workspace], workspaceId: workspace.id, invoke, workspaceSettings: ws, onClose })}</Fragment>)}
      <Group title="Remove">
        <Row label="Remove from Key" detail="Removes the workspace from Key. The folder and its files stay on this Mac.">
          <button className="kx-settings-button kx-settings-danger" disabled={removing} onClick={() => void remove()}>
            Remove…
          </button>
        </Row>
      </Group>
      {error && (
        <p className="kx-settings-footnote kx-cite-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Indexing({ invoke, workspaceId, ws }: { invoke: Invoke; workspaceId: string; ws: Ws }) {
  const status = useLibraryStatus(invoke, workspaceId);
  const [message, setMessage] = useState("");
  // Which button's work is being queued: it shows at once, before the host answers.
  const [queuing, setQueuing] = useState<"retry" | "analyse">();
  // The switch answers at once; the next status poll confirms it.
  const [pausing, setPausing] = useState<boolean>();
  const paused = pausing ?? !!status?.activity?.paused;
  useEffect(() => setPausing(undefined), [status?.activity?.paused]);
  const setPaused = (value: boolean) => {
    setPausing(value);
    void libraryAction("search.index.control", { workspaceId, action: value ? "pause" : "resume" });
  };
  // PDFs read before the current analysis (or with the other layout setting).
  const [outdated, setOutdated] = useState<number>();
  useEffect(() => {
    void libraryAction("search.analysis.options", { workspaceId })
      .then((o) => setOutdated(o.outdated))
      .catch(() => setOutdated(undefined));
  }, [invoke, workspaceId]);
  const references = (status as { references?: { id: string; title?: string; stage: string; done: number; total: number } | null } | undefined)?.references;
  // The same run as the status bar's line (org.key.search): its count never goes backwards.
  const referenceCount = references?.stage === "resolving" && references.total ? steadyCount(`references:${references.id}`, references.done, references.total) : undefined;
  const counts = status?.counts;
  const failed = counts?.attention ?? 0;
  return (
    <>
      <Group title="Indexing" help="settings.search.indexing" footer={message || "Indexing reads each source once so search can find it. Sources you open or scroll to go first."}>
        {counts && (
          <div className="kx-settings-stats">
            <div>
              <strong>{counts.ready.toLocaleString()}</strong>
              <span>searchable</span>
            </div>
            <div>
              <strong>{counts.indexing.toLocaleString()}</strong>
              <span>waiting</span>
            </div>
            <div>
              <strong>{(status?.vectors ?? 0).toLocaleString()}</strong>
              <span>passages</span>
            </div>
            <div data-tone={failed ? "attention" : undefined}>
              <strong>{failed.toLocaleString()}</strong>
              <span>need attention</span>
            </div>
          </div>
        )}
        {status?.activity && (status.activity.batchTotal > 0 || status.activity.paused || olderSources(status.backfill) > 0) && (
          <div className="kx-settings-row kx-settings-row-wide">
            <ActivityPanel activity={status.activity} modelReady={status.model.state === "ready"} onPause={setPaused} backfill={status.backfill} />
          </div>
        )}
        {references && (
          <Row label={references.stage === "detecting" ? "Finding references" : "Looking up references"} detail={`${references.title || "Untitled"}${referenceCount ? ` · ${referenceCount.done} of ${referenceCount.total}` : ""}`}>
            <Waiting kind="references" size={12} className="kx-search-spinner" />
          </Row>
        )}
        <Row label="Pause indexing" detail="Stops reading new sources until Key quits. Search keeps working on what is already indexed.">
          <input type="checkbox" className="kx-switch" aria-label="Pause indexing" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
        </Row>
        <Row label="On battery" help="settings.indexing.battery" detail={BATTERY_MODES.find(([mode]) => mode === (ws.state?.effective.battery ?? "low"))?.[2]}>
          <select
            className="kx-settings-select"
            aria-label="Indexing on battery"
            value={ws.state?.effective.battery ?? "low"}
            disabled={!ws.state}
            onChange={(e) => void ws.patch({ battery: e.target.value as BatteryMode })}
          >
            {BATTERY_MODES.map(([mode, label]) => (
              <option key={mode} value={mode}>
                {label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Retry failed sources" detail={failed ? `${failed.toLocaleString()} could not be read, often a damaged or password-protected PDF` : "None failed"}>
          <button
            className="kx-settings-button"
            disabled={!failed || !!queuing}
            aria-busy={queuing === "retry"}
            onClick={async () => {
              setQueuing("retry");
              setMessage("Queuing failed sources again…");
              try {
                const count = await libraryAction("search.index.control", { workspaceId, action: "retry_failed" });
                setMessage(count ? `Queued ${count} ${count === 1 ? "source" : "sources"} again.` : "Nothing to retry.");
              } catch (error) {
                setMessage(`Could not retry: ${error instanceof Error ? error.message : String(error)}`);
              } finally {
                setQueuing(undefined);
              }
            }}
          >
            {queuing === "retry" ? "Retrying…" : "Retry"}
          </button>
        </Row>
        <Row
          label="Analyse PDFs again"
          detail={
            outdated === undefined
              ? "Read PDFs again with the current settings."
              : outdated
                ? `${outdated.toLocaleString()} ${outdated === 1 ? "PDF uses" : "PDFs use"} an older analysis`
                : "Every PDF is up to date"
          }
        >
          <button
            className="kx-settings-button"
            disabled={!outdated || !!queuing}
            aria-busy={queuing === "analyse"}
            onClick={async () => {
              setQueuing("analyse");
              setMessage(`Queuing ${outdated?.toLocaleString()} PDFs for analysis…`);
              try {
                const result = await libraryAction("search.analysis.options", { workspaceId, reanalyzeOutdated: true });
                setMessage(`Queued ${outdated?.toLocaleString()} PDFs for analysis.`);
                setOutdated(result.outdated);
              } catch (error) {
                setMessage(`Could not queue the analysis: ${error instanceof Error ? error.message : String(error)}`);
              } finally {
                setQueuing(undefined);
              }
            }}
          >
            {queuing === "analyse" ? "Queuing…" : "Analyse"}
          </button>
        </Row>
      </Group>
      <Group>
        <Row label="Models and PDF layout" detail="Shared by every workspace.">
          <button className="kx-settings-link" onClick={() => openKeySettings("search")}>
            Search &amp; models
            <Icon name="chevronRight" size={10} />
          </button>
        </Row>
      </Group>
    </>
  );
}

/** Sources › When a source is added: looking it up (org.key.metadata) and finding its PDF
 *  (org.key.pdf). */
function WhenAdded({ invoke, workspaceId, ws }: { invoke: Invoke; workspaceId: string; ws: Ws }) {
  const status = useLibraryStatus(invoke, workspaceId);
  const lookups = ws.state?.effective.lookups ?? true;
  const ownLookups = ws.state?.own.lookups;
  // Looking sources up is org.key.metadata's: its row leaves with it, its choice is kept.
  const metadata = useSeam<MetadataLookups>("org.key.metadata.lookups");
  // Find PDF is org.key.pdf's: while it is off the switch is off limits and says why.
  const pdfFinder = usePdfFinder();
  return (
    <Group title="When a source is added" help="settings.search.metadata" footer="Only identifiers and titles are sent to OpenAlex and Crossref, never your files or notes.">
      {metadata && (
        <Row
          label="Look up its details"
          detail={
            !lookups
              ? "Only when you ask."
              : status?.enrichment
                ? `${status.enrichment.toLocaleString()} waiting`
                : olderSources(status?.backfill)
                  ? `${olderSources(status?.backfill).toLocaleString()} older sources when idle`
                  : "Authors, journal, topics, citation counts and retraction checks, from OpenAlex."
          }
        >
          {ws.state && (
            <Overridable own={ownLookups != null} fallback={ws.state.app.lookups ? "On" : "Off"} onOwn={() => void ws.patch({ lookups: ws.state!.app.lookups })} onReset={() => void ws.patch({ lookups: null })}>
              <input type="checkbox" className="kx-switch" aria-label="Look up new sources in OpenAlex" checked={lookups} onChange={(e) => void ws.patch({ lookups: e.target.checked })} />
            </Overridable>
          )}
        </Row>
      )}
      <Row
        label="Find its PDF"
        help="settings.libraries.find-pdf"
        detail={pdfFinder ? "Look for a free, legal (open-access) PDF when a reference without one is added." : "PDF is turned off in Settings › Plugins. Your choice is kept for when it is on again."}
      >
        <input
          type="checkbox"
          className="kx-switch"
          aria-label="Find PDFs automatically when adding"
          disabled={!ws.state || !pdfFinder}
          checked={ws.state?.effective.findPdfOnAdd === true}
          onChange={(e) => void ws.patch({ findPdfOnAdd: e.target.checked })}
        />
      </Row>
    </Group>
  );
}

/** Every workspace on this Mac: open one, change its settings here, or add another. */
function Workspaces({
  invoke,
  workspaces,
  current,
  onWorkspace,
  onOpenLibrary,
  onChanged,
}: {
  invoke: Invoke;
  workspaces: WorkspaceSummary[];
  current: string;
  onWorkspace: (workspaceId: string) => void;
  onOpenLibrary?: (workspaceId: string) => void;
  onChanged: () => void;
}) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    for (const w of workspaces)
      void libraryAction("library.status.get", { workspaceId: w.id })
        .then((s) => setCounts((c) => ({ ...c, [w.id]: s.counts.all })))
        .catch(() => {});
  }, [invoke, workspaces]);
  return (
    <Group title="Your workspaces" help="settings.libraries.what" intro="settings.libraries.intro" footer="Each workspace is a folder on this Mac with its own settings. Files you link stay where they are.">
      {workspaces.map((w) => (
        <Row
          key={w.id}
          label={
            <>
              <span className="kx-settings-swatch" style={{ background: w.color || undefined }}>
                {w.icon || w.name.slice(0, 1)}
              </span>
              {w.name}
            </>
          }
          path
          detail={`${counts[w.id] === undefined ? "…" : `${counts[w.id].toLocaleString()} sources`} · ${home(w.root)}`}
        >
          {w.id === current ? (
            <span className="kx-settings-badge">Shown here</span>
          ) : (
            <button className="kx-settings-button" aria-label={`Settings for ${w.name}`} onClick={() => onWorkspace(w.id)}>
              Settings
            </button>
          )}
          {onOpenLibrary && (
            <button className="kx-settings-button" aria-label={`Open ${w.name}`} onClick={() => onOpenLibrary(w.id)}>
              Open
            </button>
          )}
        </Row>
      ))}
      <div className="kx-settings-row kx-settings-row-action">
        <button className="kx-settings-link" onClick={() => void bridge().addWorkspace().then((added) => added && onChanged())}>
          <Icon name="plus" size={11} />
          Add workspace…
        </button>
      </div>
    </Group>
  );
}
