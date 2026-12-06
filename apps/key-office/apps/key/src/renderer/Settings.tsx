import { libraryAction } from "./actions-library";
import { sanitizeReader, type ReadAloudSettings } from "../shared/reader-settings";
import type { ReadAloudVoice } from "../../../../../../plugins/org.key.pdf/ui/read-aloud";
import { PaletteEditor } from "@key-reader/ui/PaletteEditor";
import KeyboardSettings from "./commands/KeyboardSettings";
// Key Settings: a window-sized sheet with a sidebar of sections in groups, like macOS System
// Settings, with a search over the sections. Everything here applies to Key on this Mac;
// what belongs to one workspace is in Workspace Settings (WorkspaceSettings.tsx), which uses
// the same frame. Sections are listed in settings-catalog.ts. Styles in settings.css.
import { FieldRow, SectionHeader } from "@key/design-system";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LINK_PLACEMENTS, linkContextsPoint, rememberLinkPlacement } from "./link-contexts";
import type { Placement } from "./item-actions";
import { GlobalDrawer } from "./GlobalDrawer";
import { Icon, type IconName } from "./icons";
import { bridge, type AppInfo, type AppSettings, type Invoke, type Theme, type WorkspaceSummary } from "./library-api";
import "./entity.css";
import "./settings.css";
import { LocalModels, type ModelsListing } from "./models-ui";
import { useLibraryStatus } from "./status-poll";
import ServiceKeys from "./ServiceKeys";
import { useSeam } from "./contributions/seams";
import type { MetadataLookups } from "../../../../../../plugins/org.key.metadata/ui/api";
import type { LiteratureSettings } from "../../../../../../plugins/org.key.literature/ui/api";
import SpellingSettings from "./SpellingSettings";
import { contributedSettingsPage, settingsGroups, settingsSections, matches, openWorkspaceSettings, type SectionInfo, type SettingsSection } from "./settings-catalog";
import { Explain, Glossary, Hint, resetTips, setTipsShown, useTips } from "./explain";
import { hintText, type ExplainId, type HintId } from "./help-content";
import { shellUi } from "./actions-shell";
// App plugins' renderer entries (renderer/plugins/*.tsx) contribute their pages; the shell
// finds them by convention and never imports a plugin by name.
import "./plugin-index";

export type { SettingsSection } from "./settings-catalog";

/** The frame both settings windows share: the sidebar (window title, scope caption, search,
 *  sections, and the other window's matches) and the content pane. */
export function SettingsFrame<Id extends string>({
  label,
  title,
  scope,
  scopeHelp,
  groups,
  section,
  onSection,
  elsewhere,
  onClose,
  children,
}: {
  label: string;
  /** The window's name in the sidebar's head (Workspace Settings puts its picker here). */
  title: ReactNode;
  /** Who the settings apply to: "Applies to Key on this Mac" / "Applies to Thesis". */
  scope: string;
  /** What that scope means, one click away. */
  scopeHelp?: ExplainId;
  groups: SectionInfo<Id>[][];
  section: Id;
  onSection: (id: Id) => void;
  /** The other window's sections, offered when a search matches them. */
  elsewhere: { label: string; sections: SectionInfo[]; open: (id: string) => void };
  onClose: () => void;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const nav = useRef<HTMLElement>(null);
  const all = groups.flat();
  const visible = query.trim() ? all.filter((s) => matches(s, query)) : all;
  const other = query.trim() ? elsewhere.sections.filter((s) => matches(s, query)) : [];
  // Searching moves to the first section that matches, as System Settings does.
  useEffect(() => {
    if (query.trim() && visible.length && !visible.some((s) => s.id === section)) onSection(visible[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const step = (by: number) => {
    const list = visible.map((s) => s.id);
    const next = list[(list.indexOf(section) + by + list.length) % list.length];
    if (!next) return;
    onSection(next);
    nav.current?.querySelector<HTMLButtonElement>(`[data-section="${next}"]`)?.focus();
  };
  const current = all.find((s) => s.id === section) ?? all[0];
  return (
    <GlobalDrawer presentation="window" label={label} onClose={onClose}>
      <div className="kx-settings" data-modal-view={section}>
        <nav
          ref={nav}
          className="kx-settings-nav"
          aria-label={`${label} sections`}
          onKeyDown={(e) => {
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (e.target as HTMLElement).tagName !== "SELECT") {
              e.preventDefault();
              step(e.key === "ArrowDown" ? 1 : -1);
            }
          }}
        >
          <div className="kx-settings-scope">
            {title}
            <small data-settings-scope>
              {scope}
              {scopeHelp && <Explain help={scopeHelp} />}
            </small>
          </div>
          <label className="kx-settings-search">
            <Icon name="search" size={12} />
            {/* Settings open with the search field focused, never the scope's help button. */}
            <input
              type="search"
              data-autofocus
              placeholder="Search"
              aria-label={`Search ${label}`}
              value={query}
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.stopPropagation();
                  setQuery("");
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  e.stopPropagation();
                  nav.current?.querySelector<HTMLButtonElement>("button[aria-current]")?.focus();
                }
              }}
            />
          </label>
          {groups.map((group, i) => {
            const shown = group.filter((s) => visible.includes(s));
            if (!shown.length) return null;
            return (
              <div className="kx-settings-nav-group" key={i}>
                {shown.map(({ id, label, icon }) => (
                  <button key={id} data-section={id} aria-current={section === id ? "page" : undefined} tabIndex={section === id ? 0 : -1} onClick={() => onSection(id)}>
                    <SectionGlyph id={id} icon={icon} />
                    {label}
                  </button>
                ))}
              </div>
            );
          })}
          {!visible.length && !other.length && <p className="kx-settings-nav-empty">No results</p>}
          {!!other.length && (
            <div className="kx-settings-nav-group kx-settings-elsewhere" role="group" aria-label={`Found in ${elsewhere.label}`}>
              <h4>Found in {elsewhere.label}</h4>
              {other.map(({ id, label, icon }) => (
                <button key={id} data-elsewhere={id} tabIndex={-1} onClick={() => elsewhere.open(id)}>
                  <SectionGlyph id={id} icon={icon} />
                  {label}
                  <Icon name="arrowRight" size={10} />
                </button>
              ))}
            </div>
          )}
        </nav>
        <div className="kx-settings-body">
          <header>
            <h1>{current.label}</h1>
            <button className="kx-sheet-close" aria-label={`Close ${label}`} onClick={onClose}>
              <Icon name="close" size={10} />
            </button>
          </header>
          <div className="kx-settings-scroll" key={section}>
            {children}
          </div>
        </div>
      </div>
    </GlobalDrawer>
  );
}

const SectionGlyph = ({ id, icon }: { id: string; icon: IconName }) => (
  <span className="kx-settings-glyph" data-section={id}>
    <Icon name={icon} size={12} />
  </span>
);

/** A setting a workspace can take its own value for, else the app's default: "Using app
 *  default · Change", or its own control with a way back to the default. */
export function Overridable({ own, fallback, onOwn, onReset, children }: { own: boolean; fallback: ReactNode; onOwn: () => void; onReset: () => void; children: ReactNode }) {
  return own ? (
    <>
      {children}
      <button className="kx-settings-link kx-settings-reset" onClick={onReset}>
        Use app default
      </button>
    </>
  ) : (
    <span className="kx-settings-default" data-default>
      <span>Using app default · {fallback}</span>
      <Explain help="settings.override" />
      <button className="kx-settings-button" onClick={onOwn}>
        Change
      </button>
    </span>
  );
}

export default function Settings({
  section,
  onSection,
  invoke,
  workspaceId,
  workspaces,
  settings,
  info,
  onSettings,
  onClose,
  onShowWelcome,
  onOpenLibrary,
  onWorkspacesChanged,
}: {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  invoke: Invoke;
  /** The window's workspace: the one whose host formats previews and answers status. */
  workspaceId?: string;
  workspaces: WorkspaceSummary[];
  settings: AppSettings;
  info: AppInfo;
  onSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onShowWelcome: () => void;
  onOpenLibrary: (workspaceId: string) => void;
  onWorkspacesChanged: () => void;
}) {
  const host = workspaceId ?? workspaces[0]?.id;
  // The database connectors' group (org.key.literature), while it is on.
  const literature = useSeam<LiteratureSettings>("org.key.literature.settings");
  return (
    <SettingsFrame
      label="Key Settings"
      title={
        <strong className="kx-settings-title">
          <Icon name="gear" size={13} />
          Key Settings
        </strong>
      }
      scope="Applies to Key on this Mac"
      scopeHelp="settings.scope.app"
      groups={settingsGroups<SettingsSection>("app")}
      section={settingsSections("app").some((s) => s.id === section) ? section : "general"}
      onSection={onSection}
      elsewhere={{ label: "Workspace Settings", sections: settingsSections("workspace"), open: (id) => openWorkspaceSettings(id as never) }}
      onClose={onClose}
    >
      {contributedSettingsPage("app", section)?.({ workspaces, workspaceId: host, invoke, info, settings, onSettings, onSection })}
      {section === "keyboard" && <KeyboardSettings keyboard={settings.keyboard} onChange={(keyboard) => onSettings({ keyboard })} />}
      {section === "general" && <General settings={settings} workspaceId={host} onSettings={onSettings} onShowWelcome={onShowWelcome} onClose={onClose} />}
      {section === "workspaces" && <Workspaces invoke={invoke} workspaces={workspaces} onOpenLibrary={onOpenLibrary} onChanged={onWorkspacesChanged} />}
      {section === "spelling" && <SpellingSettings />}
      {section === "search" && <SearchSettings invoke={invoke} workspaceId={host} info={info} settings={settings} onSettings={onSettings} />}
      {section === "privacy" && <PrivacySettings settings={settings} onSettings={onSettings} />}
      {section === "services" && (
        <>
          <ServiceKeys invoke={invoke} />
          {literature && <literature.ConnectorsGroup workspaceId={host} />}
        </>
      )}
      {section === "about" && <About info={info} />}
    </SettingsFrame>
  );
}

/** A titled, rounded group of rows: the kit's SectionHeader over a card of FieldRows. */
export function Group({ title, footer, children, help, intro }: { title?: string; footer?: ReactNode; children: ReactNode; help?: ExplainId; intro?: HintId }) {
  return (
    <section className="kx-settings-group">
      {title && (
        <SectionHeader
          className="kx-settings-group-header"
          title={
            <>
              {title}
              {help && <Explain help={help} />}
            </>
          }
        />
      )}
      {!title && help && <Explain help={help} label className="kx-settings-group-explain" />}
      {intro && <Hint help={intro} />}
      <div className="kx-settings-rows">{children}</div>
      {footer && <p className="kx-settings-footnote">{footer}</p>}
    </section>
  );
}
/** A setting (the kit's FieldRow): its label and a quiet line beneath, the control at the end.
 *  A `path` line stays on one line, cut at the end, with the whole path on hover. */
export function Row({ label, detail, children, path, help }: { label: ReactNode; detail?: ReactNode; children?: ReactNode; path?: boolean; help?: ExplainId }) {
  return (
    <FieldRow
      className="kx-settings-row"
      label={
        <span className="kx-settings-label">
          {label}
          {help && <Explain help={help} />}
        </span>
      }
      hint={
        detail &&
        (path ? (
          <span className="kx-settings-path" title={typeof detail === "string" ? detail : undefined}>
            {detail}
          </span>
        ) : (
          detail
        ))
      }
    >
      {children}
    </FieldRow>
  );
}

const THEMES: [Theme, string, IconName][] = [
  ["system", "Automatic", "display"],
  ["light", "Light", "sun"],
  ["dark", "Dark", "moon"],
];

/** Appearance tiles, shared with onboarding. */
export function ThemePicker({ value, onChange }: { value: Theme; onChange: (theme: Theme) => void }) {
  return (
    <div className="kx-theme-picker" role="radiogroup" aria-label="Appearance">
      {THEMES.map(([id, label, icon]) => (
        <button key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}>
          <span className="kx-theme-preview" data-theme-preview={id}>
            <span />
            <span />
          </span>
          <span>
            <Icon name={icon} size={12} />
            {label}
          </span>
        </button>
      ))}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["Search everything", "⌘⇧F"],
  ["Open quickly", "⌘P"],
  ["New tab", "⌘T"],
  ["Commands", "⌘K"],
  ["Key Settings", "⌘,"],
  ["Workspace Settings", "⌥⌘,"],
];

type OpenAtLaunch = "workspaces" | "restore" | "last";
const OPEN_AT_LAUNCH: [OpenAtLaunch, string][] = [
  ["workspaces", "Show workspaces"],
  ["restore", "Reopen windows from last time"],
  ["last", "Open the last workspace"],
];

function General({
  settings,
  workspaceId,
  onSettings,
  onShowWelcome,
  onClose,
}: {
  settings: AppSettings;
  workspaceId?: string;
  onSettings: (patch: Partial<AppSettings>) => void;
  onShowWelcome: () => void;
  onClose: () => void;
}) {
  const mac = typeof navigator === "undefined" || /Mac/.test(navigator.platform);
  const trayPlace = mac ? "menu bar" : "notification area";
  const linkContexts = useSyncExternalStore(linkContextsPoint.subscribe, linkContextsPoint.all);
  // Added by the workspace launcher; older builds' settings files do not have it.
  const openAtLaunch = (settings as AppSettings & { openAtLaunch?: OpenAtLaunch }).openAtLaunch ?? "workspaces";
  const reader = sanitizeReader(settings.reader);
  return (
    <>
      <Group title="Startup">
        <Row label="When Key opens">
          <select className="kx-settings-select" aria-label="When Key opens" value={openAtLaunch} onChange={(e) => onSettings({ openAtLaunch: e.target.value } as Partial<AppSettings>)}>
            {OPEN_AT_LAUNCH.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Row>
        <Row
          label={`Show Key in the ${trayPlace}`}
          detail={`Quick Capture, Search and your recent workspaces from the ${trayPlace}. Key keeps running there when you close its windows${mac ? "" : ", and minimised windows wait there"}.`}
        >
          <input type="checkbox" className="kx-switch" aria-label={`Show Key in the ${trayPlace}`} checked={settings.menuBarExtra === true} onChange={(e) => onSettings({ menuBarExtra: e.target.checked })} />
        </Row>
      </Group>
      <Group title="Tabs">
        <Row label="New tabs open">
          <select className="kx-settings-select" aria-label="New tabs open" value={settings.newTabPosition ?? "next"} onChange={(e) => onSettings({ newTabPosition: e.target.value as "next" | "end" })}>
            <option value="next">After the active tab</option>
            <option value="end">At the end</option>
          </select>
        </Row>
        {linkContexts.map(({ data: c }) => (
          <Row key={c.id} label={c.label}>
            <select
              className="kx-settings-select"
              aria-label={`${c.label} open`}
              value={settings.linkPlacement?.[c.id] ?? c.default}
              onChange={(e) => {
                const linkPlacement = { ...(settings.linkPlacement ?? {}), [c.id]: e.target.value as Placement };
                rememberLinkPlacement(linkPlacement);
                onSettings({ linkPlacement });
              }}
            >
              {LINK_PLACEMENTS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Row>
        ))}
      </Group>
      <Group title="Reading" footer="Key remembers the view you used last for each kind of source. Switch with ⇧⌘R while reading.">
        <Row label="Open PDFs in reading mode" help="settings.reading.mode" detail="The text, reflowed in your font and size. Highlights stay on the PDF.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Open PDFs in reading mode"
            checked={settings.readingMode?.pdf === true}
            onChange={(e) => onSettings({ readingMode: { web: settings.readingMode?.web === true, pdf: e.target.checked } })}
          />
        </Row>
        <Row label="Open saved web pages in reading mode" detail="The article without the site around it. Pages that do not read well open as saved.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Open saved web pages in reading mode"
            checked={settings.readingMode?.web === true}
            onChange={(e) => onSettings({ readingMode: { pdf: settings.readingMode?.pdf === true, web: e.target.checked } })}
          />
        </Row>
        <Row label="Open PDFs at" detail="The zoom a PDF opens at the first time. After that it opens where you left it.">
          <select className="kx-settings-select" aria-label="Open PDFs at" value={reader.fit} onChange={(e) => onSettings({ reader: { ...reader, fit: e.target.value === "page" ? "page" : "width" } })}>
            <option value="width">Page width</option>
            <option value="page">Whole page</option>
          </select>
        </Row>
        <Row label="Show citation cards on hover" detail="A card for a citation or link when the pointer rests on it. Clicking still shows it.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Show citation cards on hover"
            checked={reader.citationHover}
            onChange={(e) => onSettings({ reader: { ...reader, citationHover: e.target.checked } })}
          />
        </Row>
        <Row label="Mark links and citations" detail="A faint underline under links and citations in PDFs. Unmarked, they still open when clicked.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Mark links and citations"
            checked={reader.linkHighlights}
            onChange={(e) => onSettings({ reader: { ...reader, linkHighlights: e.target.checked } })}
          />
        </Row>
      </Group>
      <ReadAloudSettingsGroup workspaceId={workspaceId} value={reader.readAloud} onChange={(readAloud) => onSettings({ reader: { ...reader, readAloud } })} />
      <Group title="Highlight colours" footer="This workspace's colours, in every reader. A removed colour's highlights keep it. Press a colour's key with text selected to highlight in it.">
        <div className="kx-settings-row kx-settings-row-wide">
          <PaletteEditor workspaceId={workspaceId} />
        </div>
      </Group>
      <Group title="Keyboard">
        <div className="kx-settings-row kx-settings-row-wide">
          <dl className="kx-settings-keys">
            {SHORTCUTS.map(([label, keys]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <kbd>{keys}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <Row label="All keyboard shortcuts">
          <button
            className="kx-settings-button"
            onClick={() => {
              onClose();
              window.dispatchEvent(new CustomEvent("key:shortcuts"));
            }}
          >
            Show all
          </button>
        </Row>
      </Group>
      <Group title="Getting started">
        <Row label="Welcome tour" detail="Set up a library, Zotero and appearance again.">
          <button className="kx-settings-button" onClick={onShowWelcome}>
            Show welcome
          </button>
        </Row>
        <TipsRow />
      </Group>
      <Group title="Glossary" intro="settings.general.glossary">
        <div className="kx-settings-row kx-settings-row-wide kx-settings-glossary">
          <Glossary />
        </div>
      </Group>
    </>
  );
}

/** First-use tips: on or off for the whole app, and the ones already seen shown again. */
function TipsRow() {
  const tips = useTips();
  return (
    <Row label="Show tips" detail={hintText("settings.general.tips")}>
      <button className="kx-settings-button" disabled={tips.off || !tips.seen.length} onClick={resetTips}>
        Show again
      </button>
      <input type="checkbox" className="kx-switch" aria-label="Show tips" checked={!tips.off} onChange={(e) => setTipsShown(e.target.checked)} />
    </Row>
  );
}

/** Every workspace on this Mac; what belongs to one is in its Workspace Settings. */
function Workspaces({
  invoke,
  workspaces,
  onOpenLibrary,
  onChanged,
}: {
  invoke: Invoke;
  workspaces: WorkspaceSummary[];
  onOpenLibrary: (workspaceId: string) => void;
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
          detail={`${counts[w.id] === undefined ? "…" : `${counts[w.id].toLocaleString()} sources`} · ${w.root.replace(/^\/Users\/[^/]+/, "~")}`}
        >
          <button className="kx-settings-button" aria-label={`Settings for ${w.name}`} onClick={() => openWorkspaceSettings("workspace", w.id)}>
            Settings…
          </button>
          <button className="kx-settings-button" onClick={() => onOpenLibrary(w.id)}>
            Open
          </button>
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

/** The models and how PDFs are read: installed once on this Mac, used by every workspace. */
function SearchSettings({
  invoke,
  workspaceId,
  info,
  settings,
  onSettings,
}: {
  invoke: Invoke;
  workspaceId?: string;
  info: AppInfo;
  settings: AppSettings;
  onSettings: (patch: Partial<AppSettings>) => void;
}) {
  const status = useLibraryStatus(invoke, workspaceId);
  const statusModels = (status as { models?: ModelsListing } | undefined)?.models;
  const accelerator = (status?.model as { accelerator?: string } | undefined)?.accelerator;
  return (
    <>
      <LocalModels
        workspaceId={workspaceId}
        statusModels={statusModels}
        autoDownload={settings.modelsAutoDownload !== false}
        onAutoDownload={(value) => onSettings({ modelsAutoDownload: value })}
        ownSourcesOnly={settings.modelsOwnSourcesOnly === true}
        onOwnSourcesOnly={(value) => onSettings({ modelsOwnSourcesOnly: value })}
        accelerator={accelerator}
      />
      <Group title="PDF analysis">
        <Row label="Use the layout model" help="settings.search.layout" detail="Better reading order, tables and columns; about a second per page, on this Mac.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Use the layout model"
            checked={settings.layoutModel}
            onChange={(e) => onSettings({ layoutModel: e.target.checked })}
          />
        </Row>
      </Group>
      <Group footer="Indexing progress, pausing and analysing PDFs again are per workspace.">
        <Row label="Indexing in this workspace">
          <button className="kx-settings-button" onClick={() => openWorkspaceSettings("indexing")}>
            Workspace Settings…
          </button>
        </Row>
      </Group>
    </>
  );
}

/** What leaves this Mac, and the default for automatic lookups. */
function PrivacySettings({ settings, onSettings }: { settings: AppSettings; onSettings: (patch: Partial<AppSettings>) => void }) {
  // The lookups' settings are org.key.metadata's: they leave with it and keep their values.
  const metadata = useSeam<MetadataLookups>("org.key.metadata.lookups");
  return (
    <>
      {metadata && <Group title="Metadata lookups" help="settings.search.metadata" footer="Only identifiers and titles are sent to OpenAlex and Crossref, never your files or notes.">
        <Row label="Look up new sources automatically" detail="Fills in authors, journal, topics, citation counts and retractions. The default for every workspace; a workspace can choose its own.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Look up new sources automatically"
            checked={settings.openalex}
            onChange={(e) => onSettings({ openalex: e.target.checked })}
          />
        </Row>
        <Row label="Contact email" help="settings.search.email" detail="Optional. OpenAlex answers faster when requests carry one.">
          <input
            className="kx-settings-select"
            type="email"
            aria-label="OpenAlex contact email"
            placeholder="you@example.org"
            defaultValue={settings.openalexMailto}
            onBlur={(e) => e.target.value.trim() !== settings.openalexMailto && onSettings({ openalexMailto: e.target.value.trim() })}
          />
        </Row>
      </Group>}
      <Group title="What leaves this Mac">
        <Row label="Your files, notes and searches" detail="Stay on this Mac. Search runs on a local model." />
        <Row label="Identifiers and titles" detail="To OpenAlex and Crossref, when lookups are on or you ask." />
        <Row label="Web searches" detail="To the providers turned on in Web & browser." />
        <Row label="AI assistant" detail="Only when you ask, with just the passages a task needs." />
      </Group>
    </>
  );
}

function About({ info }: { info: AppInfo }) {
  const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");
  return (
    <>
      <div className="kx-settings-about">
        <span className="kx-settings-appicon">
          <Icon name="books" size={30} />
        </span>
        <div>
          <strong>Key</strong>
          <span>
            Version {info.version} · Electron {info.electron}
          </span>
        </div>
      </div>
      <Group title="Where your data lives">
        {[
          ["App settings", info.userData],
          ["Libraries", info.workspaceParent],
          ["Search model", info.modelDir],
        ].map(([label, path]) => (
          <Row key={label} label={label} path detail={home(path)}>
            <button className="kx-settings-button" onClick={() => void shellUi.revealPath(path)}>
              Show in Finder
            </button>
          </Row>
        ))}
      </Group>
      <Group title="Licences">
        <Row label="Key" detail="MIT licence." />
        <Row label="Acknowledgements" detail="Open-source software, fonts, models and citation styles Key includes.">
          <button className="kx-settings-button" disabled={!info.notices} onClick={() => info.notices && void shellUi.openPath(info.notices)}>
            Open
          </button>
        </Row>
      </Group>
    </>
  );
}

/** Read Aloud in the PDF reader and reading mode: the voice, a speech program of the user's own,
 *  the speed and what a reading leaves out (shared/reader-settings.ts). */
function ReadAloudSettingsGroup({ workspaceId, value, onChange }: { workspaceId?: string; value: ReadAloudSettings; onChange(next: ReadAloudSettings): void }) {
  const [voices, setVoices] = useState<ReadAloudVoice[] | null>(null);
  const [command, setCommand] = useState(value.command);
  useEffect(() => setCommand(value.command), [value.command]);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    void libraryAction("pdf.readAloud.voices", { workspaceId })
      .then((reply) => live && setVoices(reply.voices))
      .catch(() => live && setVoices([]));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  const set = (patch: Partial<ReadAloudSettings>) => onChange({ ...value, ...patch });
  const skips: [keyof ReadAloudSettings, string, string][] = [
    ["skipHeadings", "Skip headings", "Section titles are left out. Running headers and page numbers are never read."],
    ["skipFootnotes", "Skip footnotes", "Notes at the foot of the page are left out."],
    ["skipLineNumbers", "Skip line numbers", "Numbered lines, as in preprints and manuscripts, are read without their numbers."],
    ["skipCitations", "Skip citations and references", "\u201c(Smith et al., 2020)\u201d, \u201c[3]\u201d and the reference list are left out."],
  ];
  return (
    <Group title="Read Aloud" footer="Start it with the speaker button in a PDF, or ⌥⌘R. It reads from the top of the page in view. Figures, tables and equations are not read.">
      <Row label="Voice" detail="Without a choice, each sentence gets a voice for its language when one is installed.">
        <select className="kx-settings-select" aria-label="Read Aloud voice" value={value.voice} disabled={!!value.command} onChange={(e) => set({ voice: e.target.value })}>
          <option value="">For each sentence's language</option>
          {value.voice && !voices?.some((voice) => voice.id === value.voice) && <option value={value.voice}>{value.voice}</option>}
          {(voices ?? []).map((voice) => (
            <option key={voice.id} value={voice.id}>
              {voice.name} ({voice.lang})
            </option>
          ))}
        </select>
      </Row>
      <Row label="Speed">
        <select className="kx-settings-select" aria-label="Read Aloud speed" value={value.rate} onChange={(e) => set({ rate: Number(e.target.value) })}>
          {[0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((rate) => (
            <option key={rate} value={rate}>
              {rate === 1 ? "Normal" : `${rate}×`}
            </option>
          ))}
        </select>
      </Row>
      {skips.map(([key, label, detail]) => (
        <Row key={key} label={label} detail={detail}>
          <input type="checkbox" className="kx-switch" aria-label={label} checked={value[key] === true} onChange={(e) => set({ [key]: e.target.checked })} />
        </Row>
      ))}
      <Row
        label="Your own speech program"
        detail="A command for a local or self-hosted text-to-speech program, such as Piper. It gets each sentence on its input, and KEY_SPEECH_LANG, KEY_SPEECH_RATE, KEY_SPEECH_WPM and KEY_SPEECH_VOICE. Empty: the system's voices."
      >
        <input
          className="kx-settings-select"
          aria-label="Your own speech program"
          spellCheck={false}
          placeholder="piper --model en_US-amy-medium.onnx --output-raw | aplay -r 22050 -f S16_LE"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onBlur={() => command.trim() !== value.command && set({ command: command.trim() })}
        />
      </Row>
    </Group>
  );
}
