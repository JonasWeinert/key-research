import { libraryAction } from "./actions-library";
import { sanitizeReader, type ReadAloudSettings } from "../shared/reader-settings";
import type { ReadAloudVoice } from "../../../../../../plugins/org.key.pdf/ui/read-aloud";
import KeyboardSettings from "./commands/KeyboardSettings";
// Key Settings: a window-sized sheet with a sidebar of sections in groups, like macOS System
// Settings, with a search over the sections. Everything here applies to Key on this Mac;
// what belongs to one workspace is in Workspace Settings (WorkspaceSettings.tsx), which uses
// the same frame. Sections are listed in settings-catalog.ts. Styles in settings.css.
import { FieldRow, SectionHeader } from "@key/design-system";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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
import { contributedSettingsPage, contributedSettingsSections, settingsGroups, settingsPages, settingsSections, settingsSectionsPoint, matches, openWorkspaceSettings, type SectionInfo, type SettingsSection } from "./settings-catalog";
import { useContributionPoint } from "./contributions/registry";
import { Explain, Glossary, Hint, resetTips, setTipsShown, useTips } from "./explain";
import { hintText, type ExplainId, type HintId } from "./help-content";
import { shellUi } from "./actions-shell";
// App plugins' renderer entries (renderer/plugins/*.tsx) contribute their pages; the shell
// finds them by convention and never imports a plugin by name.
import "./plugin-index";

export type { SettingsSection } from "./settings-catalog";

/** Where Settings is: a page of Key's part of the sidebar, or of the workspace's. */
export type SettingsPlace = { window: "app" | "workspace"; section: string };

/** Settings' frame: it fills the window. A sidebar with the way back to the app, a search over
 *  every page, Key's pages and then the open workspace's; and the page beside it, under its
 *  title and a sentence on what it is for. */
export function SettingsFrame({
  place,
  onPlace,
  workspaces,
  workspaceId,
  onWorkspace,
  onClose,
  children,
}: {
  place: SettingsPlace;
  onPlace: (place: SettingsPlace) => void;
  workspaces: WorkspaceSummary[];
  /** The workspace whose pages the sidebar's second part lists; none hides that part. */
  workspaceId?: string;
  onWorkspace?: (workspaceId: string) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const nav = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useContributionPoint(settingsPages);
  useContributionPoint(settingsSectionsPoint);
  const workspace = workspaces.find((w) => w.id === workspaceId) ?? (workspaceId ? undefined : workspaces[0]);
  const parts: { window: SettingsPlace["window"]; groups: SectionInfo[][] }[] = [{ window: "app", groups: settingsGroups("app") }, ...(workspace ? [{ window: "workspace" as const, groups: settingsGroups("workspace") }] : [])];
  const all = parts.flatMap((part) => part.groups.flat().map((s) => ({ ...s, window: part.window })));
  const searching = !!query.trim();
  const visible = searching ? all.filter((s) => matches(s, query)) : all;
  const at = (s: { window: string; id: string }) => s.window === place.window && s.id === place.section;
  const current = all.find(at) ?? all[0];
  // Searching moves to the first page that matches, as System Settings does.
  useEffect(() => {
    if (searching && visible.length && !visible.some(at)) onPlace({ window: visible[0].window, section: visible[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  // The settings on the page that match the search are marked, and the first is brought into view.
  useEffect(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const mark = () => {
      let first: Element | undefined;
      for (const row of body.current?.querySelectorAll(".kx-settings-row") ?? []) {
        const text = (row.textContent ?? "").toLowerCase();
        const hit = words.length > 0 && words.every((w) => text.includes(w));
        row.toggleAttribute("data-found", hit);
        if (hit) first ??= row;
      }
      (first as HTMLElement | undefined)?.scrollIntoView?.({ block: "nearest" });
    };
    mark();
    // A page that loads when it is opened draws its rows a moment later.
    const timer = setTimeout(mark, 350);
    return () => clearTimeout(timer);
  }, [query, place.window, place.section]);
  // The page shown is in view in the sidebar, also when a link elsewhere opened it.
  useEffect(() => {
    nav.current?.querySelector<HTMLElement>(`[data-page="${place.window}.${place.section}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [place.window, place.section]);
  const step = (by: number) => {
    const next = visible[(visible.findIndex(at) + by + visible.length) % visible.length];
    if (!next) return;
    onPlace({ window: next.window, section: next.id });
    requestAnimationFrame(() => nav.current?.querySelector<HTMLButtonElement>(`[data-page="${next.window}.${next.id}"]`)?.focus());
  };
  const scope = current?.window === "workspace" && workspace ? `Applies to ${workspace.name}` : "Applies to Key on this Mac";
  return (
    <GlobalDrawer presentation="window" label="Settings" onClose={onClose}>
      <div className="kx-settings" data-modal-view="settings" data-settings-page={current ? `${current.window}.${current.id}` : undefined}>
        <nav
          ref={nav}
          className="kx-settings-nav"
          aria-label="Settings pages"
          onKeyDown={(e) => {
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (e.target as HTMLElement).tagName !== "SELECT") {
              e.preventDefault();
              step(e.key === "ArrowDown" ? 1 : -1);
            }
          }}
        >
          <button className="kx-settings-back" tabIndex={-1} onClick={onClose}>
            <Icon name="chevronLeft" size={12} />
            <span>Back to {workspace?.name ?? "Key"}</span>
            <kbd>esc</kbd>
          </button>
          <label className="kx-settings-search">
            <Icon name="search" size={12} />
            {/* Settings open with the search field focused. */}
            <input
              type="search"
              data-autofocus
              placeholder="Search settings"
              aria-label="Search settings"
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
          {parts.map((part) => {
            const groups = part.groups.map((group) => group.filter((s) => visible.some((v) => v.window === part.window && v.id === s.id))).filter((group) => group.length);
            if (!groups.length) return null;
            return (
              <div className="kx-settings-part" key={part.window} data-settings-part={part.window} role="group" aria-label={part.window === "app" ? "Key on this Mac" : "This workspace"}>
                {part.window === "app" ? (
                  <h4 className="kx-settings-part-title">
                    Key <small>on this Mac</small>
                    <Explain help="settings.scope.app" />
                  </h4>
                ) : (
                  <>
                    <h4 className="kx-settings-part-title">
                      This workspace
                      <Explain help="settings.scope.workspace" />
                    </h4>
                    {workspace && (
                      <label className="kx-settings-picker" title="Choose the workspace to change">
                        <span className="kx-settings-swatch" style={{ background: workspace.color || undefined }}>
                          {workspace.icon || <Icon name="workspace" size={12} />}
                        </span>
                        <strong>{workspace.name}</strong>
                        {workspaces.length > 1 && onWorkspace && <Icon name="chevronUpDown" size={10} />}
                        {workspaces.length > 1 && onWorkspace && (
                          <select aria-label="Workspace to change" tabIndex={-1} value={workspace.id} onChange={(e) => onWorkspace(e.target.value)}>
                            {workspaces.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </label>
                    )}
                  </>
                )}
                {groups.map((group, i) => (
                  <div className="kx-settings-nav-group" key={i}>
                    {group.map(({ id, label, icon }) => {
                      const on = !!current && current.window === part.window && current.id === id;
                      return (
                        <button key={id} data-section={id} data-page={`${part.window}.${id}`} aria-current={on ? "page" : undefined} tabIndex={on ? 0 : -1} onClick={() => onPlace({ window: part.window, section: id })}>
                          <Icon name={icon} size={16} />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            );
          })}
          {!visible.length && <p className="kx-settings-nav-empty">No setting matches. Try fewer words.</p>}
        </nav>
        <div className="kx-settings-body">
          <header>
            <span className="kx-settings-crumbs">
              Settings
              <Icon name="chevronRight" size={10} />
              {current?.window === "workspace" && workspace ? workspace.name : "Key"}
              <Icon name="chevronRight" size={10} />
              <strong>{current?.label}</strong>
            </span>
            <span className="kx-settings-chip" data-settings-scope>
              <Icon name={current?.window === "workspace" ? "workspace" : "display"} size={12} />
              {scope}
            </span>
          </header>
          <div className="kx-settings-scroll" key={current ? `${current.window}.${current.id}` : ""} ref={body}>
            <div className="kx-settings-page">
              <h1>{current?.label}</h1>
              {current?.lead && <p className="kx-settings-lead">{current.lead}</p>}
              {children}
            </div>
          </div>
        </div>
      </div>
    </GlobalDrawer>
  );
}

/** A setting a workspace can take its own value for, else the app's default: "Using Key's
 *  default · Change", or its own control with a way back to the default. */
export function Overridable({ own, fallback, onOwn, onReset, children }: { own: boolean; fallback: ReactNode; onOwn: () => void; onReset: () => void; children: ReactNode }) {
  return own ? (
    <>
      {children}
      <button className="kx-settings-link kx-settings-reset" onClick={onReset}>
        Use Key’s default
      </button>
    </>
  ) : (
    <span className="kx-settings-default" data-default>
      <span>Using Key’s default · {fallback}</span>
      <Explain help="settings.override" />
      <button className="kx-settings-button" onClick={onOwn}>
        Change
      </button>
    </span>
  );
}

export interface AppSettingsProps {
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
}

/** The pages of Key's part of Settings (what applies to Key on this Mac), without the frame. */
export function AppSettingsPages({ section, onSection, invoke, workspaceId, workspaces, settings, info, onSettings, onClose, onShowWelcome }: AppSettingsProps) {
  const host = workspaceId ?? workspaces[0]?.id;
  // The database connectors' group (org.key.literature), while it is on.
  const literature = useSeam<LiteratureSettings>("org.key.literature.settings");
  const cx = { workspaces, workspaceId: host, invoke, info, settings, onSettings, onSection, onClose };
  return (
    <>
      {section === "privacy" && <PrivacySettings settings={settings} onSettings={onSettings} onSection={onSection} />}
      {contributedSettingsPage("app", section)?.(cx)}
      {section === "keyboard" && <KeyboardSettings keyboard={settings.keyboard} onChange={(keyboard) => onSettings({ keyboard })} />}
      {section === "general" && <General settings={settings} onSettings={onSettings} onShowWelcome={onShowWelcome} onSection={onSection} />}
      {section === "reading" && <Reading settings={settings} workspaceId={host} onSettings={onSettings} />}
      {section === "spelling" && <SpellingSettings />}
      {section === "search" && <SearchSettings invoke={invoke} workspaceId={host} info={info} settings={settings} onSettings={onSettings} />}
      {/* What other plugins add to Privacy: the browser's data (org.key.web). */}
      {section === "privacy" && contributedSettingsSections("app", "privacy").map(({ id, render }) => <Fragment key={id}>{render(cx)}</Fragment>)}
      {section === "services" && (
        <>
          <ServiceKeys invoke={invoke} />
          {literature && <literature.ConnectorsGroup workspaceId={host} />}
        </>
      )}
      {section === "about" && <About info={info} />}
    </>
  );
}

/** Settings at one of Key's pages, in the frame. The workspace's pages are listed too; choosing
 *  one asks the window for it (`openWorkspaceSettings`). The app draws both parts in one frame
 *  with SettingsView. */
export default function Settings(props: AppSettingsProps) {
  const section = settingsSections("app").some((s) => s.id === props.section) ? props.section : "general";
  return (
    <SettingsFrame
      place={{ window: "app", section }}
      onPlace={(place) => (place.window === "app" ? props.onSection(place.section) : openWorkspaceSettings(place.section as never))}
      workspaces={props.workspaces}
      workspaceId={props.workspaceId}
      onClose={props.onClose}
    >
      <AppSettingsPages {...props} section={section} />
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

type OpenAtLaunch = "workspaces" | "restore" | "last";
const OPEN_AT_LAUNCH: [OpenAtLaunch, string][] = [
  ["workspaces", "Show workspaces"],
  ["restore", "Reopen windows from last time"],
  ["last", "Open the last workspace"],
];
/** What each kind of link is, under its name in Tabs and links. */
const LINK_CONTEXT_DETAIL: Record<string, string> = {
  notes: "A link to a source, note or page inside a note.",
  embeds: "An item shown inside a note or document.",
  backlinks: "The list of items that link to the one you are reading.",
};

function General({
  settings,
  onSettings,
  onShowWelcome,
  onSection,
}: {
  settings: AppSettings;
  onSettings: (patch: Partial<AppSettings>) => void;
  onShowWelcome: () => void;
  onSection: (section: SettingsSection) => void;
}) {
  const mac = typeof navigator === "undefined" || /Mac/.test(navigator.platform);
  const trayPlace = mac ? "menu bar" : "notification area";
  const linkContexts = useSyncExternalStore(linkContextsPoint.subscribe, linkContextsPoint.all);
  // Added by the workspace launcher; older builds' settings files do not have it.
  const openAtLaunch = (settings as AppSettings & { openAtLaunch?: OpenAtLaunch }).openAtLaunch ?? "workspaces";
  const [glossary, setGlossary] = useState(false);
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
          detail={mac ? "Search your libraries, copy a citation, add a source from its DOI or link and see what Key is doing, from the menu bar. Key keeps running there when you close its windows." : `Quick Capture, Search and your recent workspaces from the ${trayPlace}. Key keeps running there when you close its windows, and minimised windows wait there.`}
        >
          <input type="checkbox" className="kx-switch" aria-label={`Show Key in the ${trayPlace}`} checked={settings.menuBarExtra === true} onChange={(e) => onSettings({ menuBarExtra: e.target.checked })} />
        </Row>
      </Group>
      <Group title="Tabs and links">
        <Row label="New tabs open">
          <select className="kx-settings-select" aria-label="New tabs open" value={settings.newTabPosition ?? "next"} onChange={(e) => onSettings({ newTabPosition: e.target.value as "next" | "end" })}>
            <option value="next">After the active tab</option>
            <option value="end">At the end</option>
          </select>
        </Row>
        {linkContexts.map(({ data: c }) => (
          <Row key={c.id} label={c.label} detail={LINK_CONTEXT_DETAIL[c.id]}>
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
      <Group title="Help">
        <TipsRow />
        <Row label="Welcome tour" detail="Run the first-time setup again: a library, Zotero and appearance.">
          <button className="kx-settings-button" onClick={onShowWelcome}>
            Show welcome
          </button>
        </Row>
        <Row label="Glossary" detail={hintText("settings.general.glossary")}>
          <button className="kx-settings-button" aria-expanded={glossary} onClick={() => setGlossary(!glossary)}>
            {glossary ? "Hide" : "Show"}
          </button>
        </Row>
        {glossary && (
          <div className="kx-settings-row kx-settings-row-wide kx-settings-glossary">
            <Glossary />
          </div>
        )}
        <Row label="Keyboard shortcuts" detail="See and change the shortcut for every command.">
          <button className="kx-settings-link" onClick={() => onSection("keyboard")}>
            Keyboard
            <Icon name="chevronRight" size={10} />
          </button>
        </Row>
      </Group>
      <Group>
        <Row label="Reading mode, PDFs and Read Aloud">
          <button className="kx-settings-link" onClick={() => onSection("reading")}>
            Reading
            <Icon name="chevronRight" size={10} />
          </button>
        </Row>
      </Group>
    </>
  );
}

/** Reading: how PDFs and saved pages open, what the PDF reader marks, and Read Aloud. The
 *  highlight colours are the workspace's (Workspace › Highlights). */
function Reading({ settings, workspaceId, onSettings }: { settings: AppSettings; workspaceId?: string; onSettings: (patch: Partial<AppSettings>) => void }) {
  const reader = sanitizeReader(settings.reader);
  return (
    <>
      <Group title="Reading mode" footer="Key reopens each kind of source in the view you last used. Press ⇧⌘R to switch.">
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
      </Group>
      <Group title="PDFs">
        <Row label="Open PDFs at" detail="The zoom a PDF opens at the first time. After that it opens where you left it.">
          <select className="kx-settings-select" aria-label="Open PDFs at" value={reader.fit} onChange={(e) => onSettings({ reader: { ...reader, fit: e.target.value === "page" ? "page" : "width" } })}>
            <option value="width">Page width</option>
            <option value="page">Whole page</option>
          </select>
        </Row>
        <Row label="Show citation cards on hover" detail="A card with the cited work when the pointer rests on a citation or link. Clicking still shows it.">
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Show citation cards on hover"
            checked={reader.citationHover}
            onChange={(e) => onSettings({ reader: { ...reader, citationHover: e.target.checked } })}
          />
        </Row>
        <Row label="Mark links and citations" detail="A faint underline under links and citations. Without it, they still open when clicked.">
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
      <Group>
        <Row label="Highlight colours" detail="Each workspace has its own colours.">
          <button className="kx-settings-link" onClick={() => openWorkspaceSettings("highlights")}>
            Highlights
            <Icon name="chevronRight" size={10} />
          </button>
        </Row>
      </Group>
    </>
  );
}

/** First-use tips: on or off for the whole app, and the ones already seen shown again. */
function TipsRow() {
  const tips = useTips();
  return (
    <Row label="Tips" detail={hintText("settings.general.tips")}>
      <button className="kx-settings-button" disabled={tips.off || !tips.seen.length} onClick={resetTips}>
        Show again
      </button>
      <input type="checkbox" className="kx-switch" aria-label="Show tips" checked={!tips.off} onChange={(e) => setTipsShown(e.target.checked)} />
    </Row>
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
      <Group>
        <Row label="Indexing progress and pausing" detail="Each workspace has its own.">
          <button className="kx-settings-link" onClick={() => openWorkspaceSettings("indexing")}>
            Indexing
            <Icon name="chevronRight" size={10} />
          </button>
        </Row>
      </Group>
    </>
  );
}

/** What leaves this Mac, each with whether it is on and the page that changes it, and the
 *  default for automatic lookups. */
function PrivacySettings({ settings, onSettings, onSection }: { settings: AppSettings; onSettings: (patch: Partial<AppSettings>) => void; onSection: (section: SettingsSection) => void }) {
  // The lookups' settings are org.key.metadata's: they leave with it and keep their values.
  const metadata = useSeam<MetadataLookups>("org.key.metadata.lookups");
  const pages = new Set(settingsSections("app").map((s) => s.id));
  const to = (section: SettingsSection, label: string) =>
    pages.has(section) && (
      <button className="kx-settings-link" onClick={() => onSection(section)}>
        {label}
        <Icon name="chevronRight" size={10} />
      </button>
    );
  const state = (text: string) => <span className="kx-settings-badge">{text}</span>;
  return (
    <>
      <Group title="What leaves this Mac">
        <Row label="Identifiers and titles" detail="Sent to OpenAlex and Crossref to look up a source's details, when lookups are on or you ask.">
          {metadata && state(settings.openalex ? "On" : "Only when you ask")}
        </Row>
        <Row label="Web searches" detail="Your search text goes to the scholarly sources and search engines you turned on.">
          {to("web", "Web search")}
        </Row>
        <Row label="Text you send to Key’s AI" detail="Sent to the provider you chose, only when you ask, with just the passages the task needs.">
          {to("ai", "Key’s AI")}
        </Row>
        <Row label="Agents" detail="An agent sends what it reads to its own provider.">
          {to("agents", "Agents")}
        </Row>
        <Row label="Article downloads" detail="Go through your browser and your library's proxy.">
          {to("access", "Library access")}
        </Row>
        <Row label="Your files, notes and highlights" detail="Stay on this Mac. Search runs on a model on this Mac.">
          <span className="kx-settings-badge" data-tone="ok">
            Not sent
          </span>
        </Row>
      </Group>
      {metadata && <Group title="Lookups" help="settings.search.metadata" footer="Only identifiers and titles are sent to OpenAlex and Crossref, never your files or notes.">
        <Row label="Look up new sources automatically" detail="Fills in authors, journal, topics, citation counts and retractions. A workspace can turn this off for itself.">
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
          ["Workspaces", info.workspaceParent],
          ["Search models", info.modelDir],
        ].map(([label, path]) => (
          <Row key={label} label={label} path detail={home(path)}>
            <button className="kx-settings-button" onClick={() => void shellUi.revealPath(path)}>
              Show in Finder
            </button>
          </Row>
        ))}
      </Group>
      <Group title="Licences">
        <Row label="Key" detail="MIT licence. Free and non-commercial." />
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
