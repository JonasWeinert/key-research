import { shellUi } from "./actions-shell";
import { workspaceAction } from "./actions-workspace";
import { groupTabsApi, shellLayoutApi } from "./actions-shell-layout";
import { libraryAction } from "./actions-library";
import { Button, Input } from "@key/design-system";
import { Icon, type IconName } from "./icons";
import { lazyComponent } from "./lazy";
import { settingsTarget, type SettingsSection, type SettingsTarget, type WorkspaceSettingsSection } from "./settings-catalog";
import { bridge, type AppInfo, type AppSettings, type Note } from "./library-api";
import { GlobalDrawerHost, GlobalDialog } from "./GlobalDrawer";
import type { SearchPreviewState } from "../../../../../../plugins/org.key.search/ui/search-preview";
import { TabSwitcher } from "./TabSwitcher";
import { installTabMenu, provideTabMenuContext } from "./tab-menu";
import { installLongJobAnnouncer } from "./long-jobs";
import { GroupTabStrip, type DropTarget, type TabDrop, type TabSummary, type TabsApi } from "./tab-strip";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LibrarySource, LibraryHit } from "../../../../../../plugins/org.key.library/ui/LibraryHome";
import "./shell.css";
import WorkspaceSwitcher from "./WorkspaceSwitcher";
import { dismissAll } from "@key-reader/ui/dismiss";
import { setShellContext, toast } from "./item-actions";
import { ContributedSidebar, revealSidebarSection } from "./contributions/sidebar";
import { ItemLayer, onShowInInspector, selectItems, useSelectedItems } from "./item-ui";
import Inspector from "./Inspector";
import { EdgePanels, panelLocation, usePanels } from "./contributions/panels";
import { entryBinding, entryLabel, menus, PALETTE_LEAD, runEntry, type PaletteContext } from "./contributions/menus";
import { ContributedHosts, DockedPanel, WebChrome, windowDropFor, type AppHostContext } from "./contributions/hosts";
import CommandCenter from "./CommandCenter";
import type { DraggedItem } from "./item-link";
import WorkspaceContent, { type ContentSpec } from "./WorkspaceContent";
import { rendererActions, useRendererActions } from "./actions-react";
import { SHOW_DOCUMENT_INFO } from "./contributions/inspector";
import type { ReaderPanelTab } from "../../../../../../plugins/org.key.pdf/ui/api";
import type { WebBarState } from "../../../../../../plugins/org.key.web/ui/BrowserBar";
import { ShareButton, ShareHost } from "./share/SharePopover";
import { GROUP_GAP, MAX_GROUPS, dragGroupSash, groupBody, layoutGroups, layoutPanel, type Rect } from "../shared/tab-model";
import { StatusBar } from "./status-bar";
import { ACTIVITY_BAR_WIDTH, SIDE_TABS_NARROW, SIDE_TABS_WIDTH, TRAFFIC_LIGHTS_END, columns, groupChrome, type LayoutPatch } from "../shared/shell-layout";
import { chooseLayout, useShellLayout } from "./theme/layout-store";
import { barRows, CustomiseBars } from "./theme/CustomiseBars";
import { customiseBar, installBarActions } from "./contributions/quick-actions";
import type { BarName } from "../shared/bars";
import { ActivityBar } from "./shell/ActivityBar";
import { GroupHeader, VerticalTabs } from "./shell/VerticalTabs";
import type { ActivityContext } from "./contributions/activity";
import "./shell/layout.css";
import { dragPassedOn, onDragEnded } from "./drag-tracking";
import { withShortcut } from "./contributions/shortcuts";
// The help point: plugins' help topics in the palette and the Help menu, and their sheet.
import "./contributions/help";
import { LiveRegions } from "./a11y";
// Loaded on first use: most sessions never open these.
const Settings = lazyComponent(() => import("./Settings").then((m) => m.default));
const WorkspaceSettings = lazyComponent(() => import("./WorkspaceSettings").then((m) => m.default));
const Onboarding = lazyComponent(() => import("./Onboarding").then((m) => m.default));
interface Workspace {
  id: string;
  name: string;
  root: string;
  icon?: string;
  color?: string;
}
interface Project {
  id: string;
  name: string;
  folder: string;
}
interface RecordItem {
  id: string;
  kind: string;
  documentHash?: string | null;
  title: string;
  body: string;
  properties: Record<string, unknown>;
  revision: number;
  workspaceId?: string;
}
interface ViewState {
  id: string;
  title: string;
  kind: string;
  workspaceId?: string;
  content?: ContentSpec;
  /** Titles of what this view showed before (oldest first), and the next one forward. */
  back?: string[];
  forward?: string;
  /** Bumped each time a link is followed in this view (or Back/Forward). */
  nav?: number;
  /** A browser tab: its bar, and the site's icon for its tab. */
  web?: WebBarState;
  favicon?: string;
}
/** Main's snapshot of this window (see `snapshot` in main/shell-main.ts). */
interface TabState {
  searchPreview?: SearchPreviewState;
  /** The workspace this window shows; other windows' workspaces for the switcher. */
  workspaceId?: string;
  windowId?: string;
  /** Numeric Electron id used by explicit UI catalogue actions. */
  actionWindowId?: number;
  windowCount?: number;
  windows?: { windowId: string; workspaceId: string }[];
  /** Editor groups, left to right. */
  groups: { id: string; size: number; activeTabId: string | null; tabIds: string[] }[];
  activeGroupId?: string;
  /** Every group's tabs; each shows one view, and a reader may carry its details-and-notes panel. */
  tabs: {
    id: string;
    groupId: string;
    pinned?: boolean;
    /** S7: the tab group (`tagGroups`) it is in. */
    groupTag?: string;
    title: string;
    views: ViewState[];
    panel?: ViewState & { ratio: number; tab?: ReaderPanelTab };
  }[];
  /** S7: the window's tab groups. */
  tagGroups?: { id: string; name: string; color: string; collapsed?: boolean }[];
  /** The focused group's tab, and the view with focus (that tab's view, or its panel). */
  activeTabId: string;
  activeViewId: string;
}
const api = () =>
  (
    window as unknown as {
      key: {
        invoke: <T>(
          command: string,
          args?: Record<string, unknown>,
          workspaceId?: string,
        ) => Promise<T>;
        workspaces: () => Promise<Workspace[]>;
        addWorkspace: () => Promise<Workspace | null>;
        openSources: (workspaceId?: string) => Promise<void>;
        openSource: (
          source: LibrarySource,
          hit?: LibraryHit,
          results?: LibraryHit[],
        ) => Promise<void>;
        tabs: () => Promise<TabState>;
        tabAction: (
          action: string,
          payload?: Record<string, unknown>,
        ) => Promise<void>;
        on: (
          event: string,
          callback: (...args: unknown[]) => void,
        ) => () => void;
      };
    }
  ).key;
// The sidebar can be dragged between these widths; below the minimum its rows stop being readable.
const SIDEBAR_MIN = 180,
  SIDEBAR_MAX = 360,
  SIDEBAR_DEFAULT = 240;
const clampSidebar = (width: number) => Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, width)));

const emptyTabs: TabState = { groups: [], tabs: [], activeTabId: "", activeViewId: "" };
/** A third of a group, at most this many pixels, from its side opens a new group there. */
const EDGE_BAND = 140;
const SASH_STEP = 0.025;
const INSPECTOR_WIDTH = 300;
const setLayout = (set: LayoutPatch) => void chooseLayout({ set }).catch(() => {});
/** The item a content pane shows, for the inspector when nothing is selected. */
function paneItem(content?: ContentSpec, title?: string): DraggedItem | undefined {
  if (!content) return undefined;
  const name = title ?? "Untitled";
  if (content.section === "note" && content.noteId) return { kind: "note", id: content.noteId, title: name };
  if (content.section === "canvas" && content.canvasId) return { kind: "canvas", id: content.canvasId, title: name };
  if (content.section === "source" && content.sourceId) return { kind: "source", id: content.sourceId, title: name };
  if (content.section === "record" && content.record?.id) return { kind: "record", id: content.record.id, title: name };
  if (content.section === "file" && content.fileId) return { kind: "file", id: content.fileId, title: name };
  // A document that is a library source's file is that source (its details, notes and what
  // links to it); one in a linked folder (the workspace's Documents folder too) is that file.
  if (content.section === "document" && content.sourceId) return { kind: "source", id: content.sourceId, title: name };
  if (content.section === "document" && content.fileId) return { kind: "file", id: content.fileId, title: name };
  if ((content.section === "person" || content.section === "venue" || content.section === "topic" || content.section === "tag") && content.entityId) return { kind: content.section, id: content.entityId, title: name };
  return undefined;
}
/** What a pane shows, so the selection follows it when that changes. */
const contentIdentity = (content?: ContentSpec) =>
  content ? [content.section, content.noteId ?? content.canvasId ?? content.sourceId ?? content.entityId ?? content.record?.id ?? content.fileId ?? content.workspaceId ?? ""].join(":") : "";

/** Each group's strip, as its GroupTabStrip shows it. */
const groupSummaries = (state: TabState) =>
  new Map(
    state.groups.map((group) => [
      group.id,
      state.tabs
        .filter((tab) => tab.groupId === group.id)
        .map(
          (tab): TabSummary => ({
            id: tab.id,
            title: tab.title,
            kind: (tab.views[0]?.kind as TabSummary["kind"]) || "home",
            favicon: tab.views[0]?.favicon,
            active: tab.id === group.activeTabId,
            closable: !tab.pinned,
            pinned: Boolean(tab.pinned),
            ...(tab.groupTag && state.tagGroups?.some((t) => t.id === tab.groupTag) ? { tag: state.tagGroups.find((t) => t.id === tab.groupTag)! } : {}),
          }),
        ),
    ]),
  );
const groupApis = new Map<string, TabsApi>();
/** A group's strip acts on main through this (one object per group, so effects keyed on it stay put). */
function groupApi(windowId: number | undefined, groupId: string): TabsApi {
  const key = `${windowId}:${groupId}`;
  let made = groupApis.get(key);
  if (!made) {
    made = groupTabsApi(bridge(), windowId, groupId);
    groupApis.set(key, made);
  }
  return made;
}
export default function App() {
  useRendererActions();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]),
    [workspaceId, setWorkspaceId] = useState<string>();
  const [projects, setProjects] = useState<Project[]>([]),
    [projectId, setProjectId] = useState<string>();
  const [tabs, setTabs] = useState<TabState>(emptyTabs);
  const [section, setSection] = useState("sources"),
    [record, setRecord] = useState<RecordItem>();
  const [error, setError] = useState(""),
    [refreshKey, setRefreshKey] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("key.sidebar.collapsed") === "true",
  );
  const sidebarSlot = useRef<HTMLDivElement>(null);
  const [sidebarWidth, setSidebarWidth] = useState(sidebarCollapsed ? 0 : 240);
  // The open width the user dragged to, remembered; the slot animates between it and 0.
  const [sidebarSize, setSidebarSize] = useState(() =>
    clampSidebar(Number(localStorage.getItem("key.sidebar.width")) || SIDEBAR_DEFAULT),
  );
  const [sidebarResizing, setSidebarResizing] = useState(false);
  useEffect(() => {
    localStorage.setItem("key.sidebar.width", String(sidebarSize));
  }, [sidebarSize]);
  useEffect(() => {
    localStorage.setItem("key.sidebar.collapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);
  useEffect(() => {
    const node = sidebarSlot.current;
    if (!node) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = Math.round(node.getBoundingClientRect().width);
        setSidebarWidth(width);
        void shellUi.sidebarWidth(width).catch(() => {});
      });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  // The layout this window draws (Settings › Appearance › Layout): which columns, in which
  // order, and how each group's content sits (its strip, inset and corners).
  const shell = useShellLayout();
  const L = shell.layout;
  const chrome = groupChrome(L);
  const order = columns(L);
  const sidebarShown = L.sidebar !== "hidden";
  // Where the editor groups' content goes, measured in window points: native views and DOM
  // panes share it, and main is told (`ui.content.setFrame`), so nothing assumes a fixed shell.
  const panesRef = useRef<HTMLDivElement>(null);
  const stripsRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight, strips: 0 });
  const measure = useCallback(() => {
    const el = panesRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const strips = Math.round(stripsRef.current?.getBoundingClientRect().left ?? 0);
    const next = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), strips };
    setArea((a) => (a.x === next.x && a.y === next.y && a.width === next.width && a.height === next.height && a.strips === next.strips ? a : next));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const el = panesRef.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(document.documentElement);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);
  // Main lays native views out in the same frame, with the same strip, inset and corners.
  useEffect(() => {
    const frame = { x: area.x, y: Math.max(0, area.y - chrome.strip), width: area.width, height: area.height + Math.min(area.y, chrome.strip), ...chrome, titleBar: chrome.strip };
    const id = requestAnimationFrame(() => void shellUi.contentFrame(frame).catch(() => {}));
    return () => cancelAnimationFrame(id);
  }, [area.x, area.y, area.width, area.height, chrome.strip, chrome.inset, chrome.radius]);
  // A sash being dragged (between groups, or a reader and its panel): what is shown until
  // main confirms it. Main moves native views once per frame meanwhile.
  const [dragSizes, setDragSizes] = useState<number[]>();
  const [dragPanel, setDragPanel] = useState<{ tabId: string; viewId: string; ratio: number }>();
  const sashFrame = useRef<number | null>(null);
  const sashPending = useRef<() => void>(undefined);
  const sashDragging = useRef(false);
  /** Sends the latest sash position to main at most once a frame. */
  const sendSash = (send: () => void) => {
    sashPending.current = send;
    if (sashFrame.current === null)
      sashFrame.current = requestAnimationFrame(() => {
        sashFrame.current = null;
        sashPending.current?.();
      });
  };
  const [dialog, setDialog] = useState<"project" | "folder" | null>(null),
    [dialogValue, setDialogValue] = useState("");
  const invoke = useCallback(
    <T,>(command: string, args?: Record<string, unknown>, id?: string) =>
      api().invoke<T>(command, args, id),
    [],
  );
  const task = async (action: () => Promise<void>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    }
  };
  const shellLayout = shellLayoutApi(bridge(), tabs.actionWindowId);
  const layoutTask = (run: () => Promise<unknown>) => void task(async () => { await run(); });
  /** Opens content in this window through the explicit ui.content.open action. */
  const openContent = (payload: Record<string, unknown>) =>
    void task(async () => { await shellUi.openContent(payload); });
  // App preferences, Settings and the first-run welcome.
  const [prefs, setPrefs] = useState<{ settings: AppSettings; info: AppInfo }>();
  // Key Settings (⌘,) and Workspace Settings (⌥⌘,): one of them at a time.
  const [settingsSection, setSettingsSectionState] = useState<SettingsSection>();
  const [workspaceSettings, setWorkspaceSettings] = useState<{ section: WorkspaceSettingsSection; workspaceId?: string }>();
  const setSettingsSection = (section: SettingsSection | undefined) => {
    setWorkspaceSettings(undefined);
    setSettingsSectionState(section);
  };
  const openSettingsTarget = (target: SettingsTarget) => {
    if (target.window === "app") return setSettingsSection(target.section);
    setSettingsSectionState(undefined);
    setWorkspaceSettings({ section: target.section, workspaceId: target.workspaceId });
    // Its picker lists every workspace, including one just added elsewhere (a Zotero import).
    refreshWorkspaces();
  };
  const [welcome, setWelcome] = useState(false);
  useEffect(() => {
    void bridge()
      .appSettings()
      .then((loaded) => {
        setPrefs(loaded);
        if (!loaded.settings.onboarded) setWelcome(true);
      })
      .catch((e) => setError(String(e)));
    // The menu's Key Settings…, or a section (a text field's spelling menu opens "spelling").
    const offApp = api().on("open-settings", (section) => (typeof section === "string" ? openSettingsTarget(settingsTarget(section)) : setSettingsSection("general")));
    const offWorkspace = api().on("open-workspace-settings", () => openSettingsTarget({ window: "workspace", section: "workspace" }));
    return () => {
      offApp?.();
      offWorkspace?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A sidebar section brought into view from elsewhere (the palette's Show reviews).
  const revealRef = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    const reveal = (e: Event) => typeof (e as CustomEvent).detail === "string" && revealRef.current((e as CustomEvent).detail);
    window.addEventListener("key:reveal-sidebar", reveal);
    return () => window.removeEventListener("key:reveal-sidebar", reveal);
  }, []);
  // S12: Customise Sidebar… and Customise Bottom Bar… (the bars' menus, the View menu, the
  // palette, Settings › Appearance › Layout).
  const [customising, setCustomising] = useState<BarName>();
  // The bars' actions (ui.layout.*, ui.quickActions.list, ui.pin.*) for this window's workspace.
  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  useEffect(() => installBarActions(rendererActions(), { workspaceId: () => workspaceRef.current, rows: barRows }), []);
  // S7: plugins' entries in a tab's menu (`tab/context`), with what the tab is.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    const off = provideTabMenuContext((tabId) => {
      const tab = tabsRef.current.tabs.find((t) => t.id === tabId);
      if (!tab) return undefined;
      const view = tab.views[0];
      return { tabId, viewId: view?.id, title: tab.title, workspaceId: view?.workspaceId ?? workspaceRef.current, pinned: Boolean(tab.pinned), ...(tab.groupTag ? { groupTag: tab.groupTag } : {}) };
    });
    const stop = installTabMenu();
    return () => (off(), stop());
  }, []);
  // X1: long background jobs are spoken (renderer/long-jobs.ts).
  useEffect(() => installLongJobAnnouncer(), []);
  useEffect(() => {
    const open = (e: Event) => {
      const bar = (e as CustomEvent).detail;
      if (bar === "sidebar" || bar === "bottomBar") setCustomising(bar);
    };
    window.addEventListener("key:customise-bar", open);
    return () => window.removeEventListener("key:customise-bar", open);
  }, []);
  // A section of either window, opened from elsewhere (the status bar, a sheet's link, the
  // other window's search): a section id (old ids too) or { window, section, workspaceId }.
  useEffect(() => {
    const open = (e: Event) => openSettingsTarget(settingsTarget((e as CustomEvent).detail));
    window.addEventListener("key:open-settings-section", open);
    return () => window.removeEventListener("key:open-settings-section", open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => api().on("keyboard-settings-changed", (keyboard) => {
    setPrefs(current => current && { ...current, settings: { ...current.settings, keyboard: keyboard as AppSettings["keyboard"] } });
  }), []);
  // An explainer's link opened the in-app browser: either settings window steps aside.
  useEffect(() => {
    const close = () => {
      setSettingsSectionState(undefined);
      setWorkspaceSettings(undefined);
    };
    window.addEventListener("key:help-navigated", close);
    return () => window.removeEventListener("key:help-navigated", close);
  }, []);
  const updatePrefs = (patch: Partial<AppSettings>) =>
    void bridge()
      .setAppSettings(patch)
      .then((settings) => {
        setPrefs((p) => p && { ...p, settings });
        // Open notes render their citations and bibliographies again in the new style.
        if ("citationStyle" in patch || "citationLocale" in patch) window.dispatchEvent(new Event("key:citation-style-changed"));
      })
      .catch((e) => setError(String(e)));
  const refreshWorkspaces = () => void api().workspaces().then(setWorkspaces).catch(() => {});
  // Names, icons and colours changed elsewhere (the workspaces window, another window).
  useEffect(() => api().on("workspaces-changed", refreshWorkspaces), []);
  useEffect(() => {
    void task(async () => {
      setWorkspaces(await api().workspaces());
      setTabs(await api().tabs());
    });
    const a = api().on("tabs-changed", () => {
      void api()
        .tabs()
        .then(setTabs)
        .catch((e) => setError(String(e)));
    });
    const b = api().on("library-changed", () => {
      setRefreshKey((k) => k + 1);
      void api().workspaces().then(setWorkspaces).catch(() => {});
    });
    return () => {
      a();
      b();
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setProjects([]);
    if (!workspaceId) return;
    void libraryAction("library.project.list", { workspaceId })
      .then((p) => {
        if (!cancelled) setProjects(p);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [invoke, workspaceId, projectId, refreshKey]);
  const chooseScope = (id?: string, project?: string) => {
    setWorkspaceId(id);
    setProjectId(project);
    openContent({
      section: "sources",
      workspaceId: id,
      projectId: project,
    });
  };
  const selectedWorkspace = workspaces.find((w) => w.id === workspaceId),
    selectedProject = projects.find((p) => p.id === projectId);
  // Once main has the sizes a sash was dragged to, its snapshot takes over again.
  useEffect(() => {
    if (sashDragging.current) return;
    setDragSizes(undefined);
    setDragPanel(undefined);
  }, [tabs]);
  const summaries = useMemo(() => groupSummaries(tabs), [tabs]);
  const activeTab = tabs.tabs.find((t) => t.id === tabs.activeTabId),
    activeView = activeTab && [activeTab.views[0], activeTab.panel].find((v) => v?.id === tabs.activeViewId);
  // The sidebar shows the window's workspace; the focused view only picks the project
  // and highlights its row (a view from another workspace changes neither).
  useEffect(() => {
    if (tabs.workspaceId) setWorkspaceId(tabs.workspaceId);
  }, [tabs.workspaceId]);
  useEffect(() => {
    const own = (activeView?.content?.workspaceId ?? activeView?.workspaceId) === tabs.workspaceId;
    if (activeView?.content) {
      setProjectId(own ? activeView.content.projectId : undefined);
      setSection(activeView.content.section);
      setRecord(activeView.content.record);
    } else if (activeView) {
      setProjectId(undefined);
      setRecord(undefined);
      setSection("");
    }
  }, [activeView?.id, activeView?.content?.record?.id, tabs.workspaceId]);
  // What plugins mount at the app level (contributions/hosts.tsx) see of the window.
  const hostCx: AppHostContext = { invoke, workspaceId, workspaces };
  const [inboxDrop, setInboxDrop] = useState<false | "inbox" | "documents">(false);
  // The window's drop overlay goes when the drag ends anywhere (a sidebar row stops the drop it
  // takes, so the window's own onDrop never hears of it), and while a target inside takes the drag.
  useEffect(() => onDragEnded(() => setInboxDrop(false)), []);
  const inboxPassed = useMemo(() => dragPassedOn(() => setInboxDrop(false)), []);
  // The shared item layer acts in this window's workspace and focused pane.
  useEffect(() => setShellContext({ invoke, workspaceId, viewId: tabs.activeViewId }), [invoke, workspaceId, tabs.activeViewId]);
  // Switching a group's tab (by keyboard, menu or code) closes menus and popovers.
  const shownTabs = tabs.groups.map((g) => g.activeTabId).join();
  useEffect(() => dismissAll("switch"), [shownTabs]);
  // A pane that gains focus is what's selected until something inside it is.
  useEffect(() => {
    const own = paneItem(activeView?.content, activeView?.title?.replace(/ •$/, ""));
    selectItems(own ? [own] : []);
  }, [activeView?.id, contentIdentity(activeView?.content)]);
  const selected = useSelectedItems();
  const [inspectorOpen, setInspectorOpen] = useState(() => localStorage.getItem("key.inspector.open") === "true");
  // Contributed panels at the agent-sidebar edge sit beside the inspector; native views make room for both.
  const edgePanels = usePanels("agentSidebar", { view: String(activeView?.content?.section ?? "home") });
  // Panels at `drawer` run across the bottom of the content, whatever the layout docks.
  const drawerPanels = usePanels("drawer", { view: String(activeView?.content?.section ?? "home") });
  /** Shows or hides a contributed panel wherever it is placed (an `inspector` one opens the inspector). */
  const togglePanel = (id: string) => {
    const opening = !edgePanels.isOpen(id);
    edgePanels.toggle(id);
    if (opening && panelLocation(id) === "inspector") setInspectorOpen(true);
  };
  const edgeWidth = workspaceId ? edgePanels.width : 0;
  const inspectorWidth = (inspectorOpen ? INSPECTOR_WIDTH : 0) + edgeWidth;
  useEffect(() => {
    localStorage.setItem("key.inspector.open", String(inspectorOpen));
    void shellUi.inspectorWidth(inspectorWidth).catch(() => {});
  }, [inspectorOpen, inspectorWidth]);
  useEffect(() => onShowInInspector(() => setInspectorOpen(true)), []);
  // The editor's File › Info (and Key's Document Info): the inspector, on the document.
  useEffect(() => {
    const show = () => {
      const own = paneItem(activeView?.content, activeView?.title?.replace(/ •$/, ""));
      selectItems(own ? [own] : []);
      setInspectorOpen(true);
    };
    window.addEventListener(SHOW_DOCUMENT_INFO, show);
    return () => window.removeEventListener(SHOW_DOCUMENT_INFO, show);
  }, [activeView]);
  // The inspector shows a document tab's Info while it shows that tab (or nothing else).
  const documentViewId = (() => {
    if (activeView?.content?.section !== "document") return undefined;
    const own = paneItem(activeView.content, activeView.title);
    const first = selected[0];
    return !first || (own && first.kind === own.kind && first.id === own.id && !first.anchor) ? activeView.id : undefined;
  })();
  // The browser's quiet notes: a finished download, a PDF that could not be opened.
  useEffect(() => api().on("browser-notice", (value) => toast(String((value as { message?: string })?.message ?? ""))), []);
  useEffect(() => api().on("toggle-inspector", () => setInspectorOpen((open) => !open)), []);
  const switchWorkspace = (id: string, newWindow = false) =>
    task(async () => { await shellUi.switchWorkspace(id, newWindow); });
  const [switcherRequest, setSwitcherRequest] = useState(0);
  useEffect(() => api().on("open-workspace-switcher", () => setSwitcherRequest((n) => n + 1)), []);
  // Cmd-Option-arrows into a DOM pane: focus lands inside it.
  useEffect(
    () =>
      api().on("focus-pane", (id) => {
        const pane = document.querySelector<HTMLElement>(`[data-content-view="${id}"]`);
        if (!pane) return;
        // The page's primary control: one it names, else its first field or list. Never a
        // decorative or help button ("Add icon", ⓘ) and never a menu trigger; with none,
        // the pane itself takes focus (S7).
        const shown = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest("[inert], [hidden], [aria-hidden='true']");
        const decorative = ".kx-page-heading-actions, .kx-page-icon, .kx-explain, [data-help], [aria-haspopup]";
        const named = [...pane.querySelectorAll<HTMLElement>("[data-autofocus], [data-primary-control]")].find(shown);
        const first = [...pane.querySelectorAll<HTMLElement>("input:not([type=hidden], [type=checkbox], [type=radio]), textarea, [contenteditable='true'], [role=listbox], [role=grid], [role=tree], [role=list][tabindex]")].find(
          (el) => shown(el) && !el.closest(decorative) && !(el as HTMLInputElement).disabled,
        );
        const target = named ?? first;
        if (target) return target.focus({ preventScroll: true });
        if (!pane.hasAttribute("tabindex")) pane.tabIndex = -1;
        pane.focus({ preventScroll: true });
      }),
    [],
  );
  // Editor groups side by side, in window points: each group's strip in the title band above
  // the measured content area. Main places native views with the same function and numbers.
  const contentWidth = area.width;
  const laidOut = layoutGroups(
    tabs.groups.map((g, i) => ({ id: g.id, size: dragSizes?.[i] ?? g.size })),
    { x: area.x, y: Math.max(0, area.y - chrome.strip), width: area.width, height: area.height + Math.min(area.y, chrome.strip) },
  );
  const groupRect = (groupId: string) => laidOut.groups.find((g) => g.id === groupId);
  /** Where each shown tab's view (and a reader's panel) sits. */
  const placed = new Map<string, Rect>();
  const panels: { tabId: string; readerId: string; panelId: string; sash: Rect; body: Rect; ratio: number }[] = [];
  for (const group of tabs.groups) {
    const rect = groupRect(group.id);
    const tab = tabs.tabs.find((t) => t.id === group.activeTabId);
    if (!rect || !tab?.views[0]) continue;
    const body = groupBody(rect, chrome);
    if (tab.panel) {
      const ratio = dragPanel?.tabId === tab.id ? dragPanel.ratio : tab.panel.ratio;
      const split = layoutPanel(body, ratio);
      placed.set(tab.views[0].id, split.main);
      placed.set(tab.panel.id, split.panel);
      panels.push({ tabId: tab.id, readerId: tab.views[0].id, panelId: tab.panel.id, sash: split.sash, body, ratio });
    } else placed.set(tab.views[0].id, body);
  }
  /** What releasing a tab dragged out of its strip at (x, y) would do: join another group's
   * strip, move into another group, or open a group of its own beside one. */
  const locateDrop = (x: number, y: number, drag: { tabId: string; groupId: string }): DropTarget | undefined => {
    if (y <= area.y + 4) {
      const strip = [...document.querySelectorAll<HTMLElement>("[data-group-strip]")].find((el) => {
        const r = el.getBoundingClientRect();
        return x >= r.left && x < r.right;
      });
      const groupId = strip?.dataset.groupStrip;
      if (!strip || !groupId || groupId === drag.groupId) return undefined;
      const rects = Array.from(strip.querySelectorAll<HTMLElement>(".kx-tab"), (el) => el.getBoundingClientRect());
      const found = rects.findIndex((r) => x < r.left + r.width / 2);
      const index = found < 0 ? rects.length : found;
      const marker = index < rects.length ? rects[index].left - 1 : (rects.at(-1)?.right ?? strip.getBoundingClientRect().left + 8) + 1;
      return { drop: { kind: "move", tabId: drag.tabId, groupId, index }, label: "Release to move to this group", marker: { x: marker } };
    }
    const cx = x;
    const rect = laidOut.groups.find((g) => cx >= g.x && cx < g.x + g.width);
    if (!rect) return undefined;
    const body = groupBody(rect, chrome);
    const onScreen = body;
    const source = tabs.groups.find((g) => g.id === drag.groupId);
    const own = rect.id === drag.groupId;
    // A group's only tab cannot leave it for a group beside it: that would empty it.
    const canSplit = !(own && (source?.tabIds.length ?? 0) < 2) && (tabs.groups.length < MAX_GROUPS || (!own && source?.tabIds.length === 1));
    const band = Math.min(EDGE_BAND, body.width / 3);
    const side = cx < body.x + band ? "left" : cx >= body.x + body.width - band ? "right" : undefined;
    if (side && canSplit) {
      const half = { ...onScreen, width: onScreen.width / 2, x: side === "left" ? onScreen.x : onScreen.x + onScreen.width / 2 };
      return { drop: { kind: "split", tabId: drag.tabId, groupId: rect.id, side }, label: `Release to open in a new group on the ${side}`, preview: half, content: true };
    }
    if (own) return { label: "Drag to a side to open a new group", content: true };
    const index = tabs.tabs.filter((t) => t.groupId === rect.id).length;
    return { drop: { kind: "move", tabId: drag.tabId, groupId: rect.id, index } satisfies TabDrop, label: "Release to move to this group", preview: onScreen, content: true };
  };
  // While a drag is over the content, native views are swapped for still frames so the
  // drop preview can be drawn over them.
  type Frame = { id: string; x: number; y: number; width: number; height: number; image: string };
  const [dragFrames, setDragFrames] = useState<Frame[]>([]);
  const dragOverlay = useRef<string | undefined>(undefined);
  // Main recaptures when what is shown changes mid-drag (the dragged-from tab comes back).
  useEffect(
    () =>
      api().on("global-overlay-frames", (result) => {
        const { id, frames } = result as { id: string; frames: Frame[] };
        if (id === dragOverlay.current) setDragFrames(frames);
      }),
    [],
  );
  const contentDragging = (dragging: boolean) => {
    if (dragging && !dragOverlay.current) {
      const id = `tab-drag-${crypto.randomUUID()}`;
      dragOverlay.current = id;
      void shellUi.openOverlay(id)
        .then((result) => {
          if (dragOverlay.current === id) setDragFrames((result?.frames ?? []) as Frame[]);
        })
        .catch(() => {});
    } else if (!dragging && dragOverlay.current) {
      const id = dragOverlay.current;
      dragOverlay.current = undefined;
      setDragFrames([]);
      void shellUi.closeOverlay(id).catch(() => {});
    }
  };
  const totalTabs = tabs.tabs.length;
  // Sections measure against the sidebar's height (the collections take at most half of it).
  const [sidebarHeight, setSidebarHeight] = useState(0);
  const sidebarScroll = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    new ResizeObserver(([entry]) => setSidebarHeight(entry.contentRect.height)).observe(el);
  }, []);
  // The layout may hide the sidebar outright; the toggle (and Show sidebar) brings it back.
  const collapsed = sidebarCollapsed || !sidebarShown;
  const toggleSidebar = () => {
    if (!sidebarShown) {
      setSidebarCollapsed(false);
      setLayout({ sidebar: "left" });
    } else setSidebarCollapsed((v) => !v);
  };
  const sidebarToggle = (
    <button
      className="key-sidebar-toggle"
      data-command-id="sidebar"
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      title={collapsed ? "Show sidebar" : "Hide sidebar"}
      onClick={toggleSidebar}
    >
      <Icon name="sidebar" />
    </button>
  );
  const navItem = (
    label: string,
    icon: IconName,
    current: boolean,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      className="kx-nav-item"
      aria-current={current ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  // Rows plugins contribute to the palette: their lead group before the window's own rows.
  const paletteRows = (() => {
    const cx: PaletteContext = { workspaceId, projectId, invoke, panelOpen: edgePanels.isOpen, togglePanel };
    const when = { view: String(activeView?.content?.section ?? "home"), "workspace.open": !!workspaceId };
    const rows = menus.visible(when, (d) => d.menu === "palette").map((entry) => ({
      lead: entry.data.group === PALETTE_LEAD,
      row: {
        id: entry.data.action, label: entryLabel(entry, cx), icon: (entry.data.icon ?? "command") as "command",
        ...(entryBinding(entry).keywords ? { keywords: entryBinding(entry).keywords } : {}),
        run: () => void Promise.resolve().then(() => runEntry(entry, cx)).catch((e) => setError(String(e))),
      },
    }));
    return { lead: rows.filter((r) => r.lead).map((r) => r.row), rest: rows.filter((r) => !r.lead).map((r) => r.row) };
  })();
  // Columns left to right; a hidden sidebar stays mounted at the left, collapsed, so its state
  // and measurements survive (and focus order follows what is drawn).
  const renderOrder = order.includes("sidebar") ? order : (["sidebar", ...order] as typeof order);
  const sideTabsWidth = L.narrowTabs ? SIDE_TABS_NARROW : SIDE_TABS_WIDTH;
  const columnWidth = (column: string) => (column === "activity" ? ACTIVITY_BAR_WIDTH : column === "sidebar" ? (collapsed ? 0 : sidebarWidth) : column === "tabs" ? sideTabsWidth : 0);
  /** How much of a column's title band the traffic lights cover: what it must keep clear. */
  const leftOf = (column: string) => {
    let left = 0;
    for (const c of renderOrder) {
      if (c === column) break;
      left += columnWidth(c);
    }
    return left;
  };
  const lightsClear = (column: string, x?: number) => ({ "--kx-lights-clear": `${Math.max(0, TRAFFIC_LIGHTS_END - (x ?? leftOf(column)))}px` });
  revealRef.current = (id) => activityCx.revealSidebar(id);
  const activityCx: ActivityContext = {
    invoke,
    workspaceId,
    section: activeView?.content?.section ?? (activeView ? "" : "home"),
    openContent,
    revealSidebar: (id) => {
      if (!sidebarShown) setLayout({ sidebar: "left" });
      setSidebarCollapsed(false);
      setTimeout(() => revealSidebarSection(id), 240);
    },
    panelOpen: (id) => edgePanels.isOpen(id),
    togglePanel,
    openSettings: () => setSettingsSection("general"),
  };
  const activityEl = L.activityBar !== "off" && (
    <ActivityBar cx={activityCx} choice={shell.activity} side={L.activityBar === "right" ? "right" : "left"} onOrder={(next) => void chooseLayout({ activity: { ...shell.activity, order: next } }).catch((e) => setError(String(e)))} />
  );
  const sideTabsEl = L.tabs === "side" && (
    <VerticalTabs
      groups={tabs.groups.map((g) => ({ id: g.id, tabs: summaries.get(g.id) ?? [], focused: tabs.groups.length < 2 || g.id === tabs.activeGroupId, api: groupApi(tabs.actionWindowId, g.id) }))}
      narrow={L.narrowTabs}
      onNarrow={(narrowTabs) => setLayout({ narrowTabs })}
      onFocusGroup={(id) => layoutTask(() => shellLayout.focusGroup(id))}
      lead={L.sidebar !== "right" && collapsed ? sidebarToggle : undefined}
      underLights={leftOf("tabs") < TRAFFIC_LIGHTS_END}
      side={L.sidebar === "right" ? "right" : "left"}
      locateDrop={locateDrop}
      onContentDrag={contentDragging}
      lone={totalTabs < 2 && (tabs.windowCount ?? 1) < 2}
      style={{ width: sideTabsWidth, ...lightsClear("tabs") } as React.CSSProperties}
    />
  );
  const panelCx = workspaceId ? {
    workspaceId,
    content: activeView?.content as { section?: string; path?: string } | undefined,
    documentViewId,
    selection: selected.map((item) => item.id).filter((id): id is string => typeof id === "string"),
    reader: (() => {
      const first = activeTab?.views[0];
      if (!first) return undefined;
      if (first.kind === "pdf") return { viewId: first.id, kind: "pdf" as const };
      return first.content?.section === "webpage" && first.content.sourceId ? { viewId: first.id, kind: "webpage" as const } : undefined;
    })(),
  } : undefined;
  const panelsEl = panelCx && <EdgePanels state={edgePanels} dock={L.panels} cx={panelCx} />;
  const drawerEl = panelCx && <EdgePanels state={drawerPanels} dock="bottom" cx={panelCx} />;
  const inspectorEl = inspectorOpen && (
    <div className="kx-dock-inspector" data-side={L.inspector} style={{ "--kx-inspector-width": `${INSPECTOR_WIDTH}px` } as React.CSSProperties}>
      <Inspector invoke={invoke} workspaceId={workspaceId} items={selected} onClose={() => setInspectorOpen(false)} documentViewId={documentViewId} content={activeView?.content as { section?: string } | undefined} />
    </div>
  );
  /** A side of the content: the inspector outermost, edge panels nearer the content. */
  const dockEls = (side: "left" | "right") => {
    const panelsHere = L.panels === side && panelsEl;
    const inspectorHere = L.inspector === side && inspectorEl;
    if (!panelsHere && !inspectorHere) return null;
    return (
      <div className="kx-dock" data-side={side}>
        {side === "left" ? <>{inspectorHere}{panelsHere}</> : <>{panelsHere}{inspectorHere}</>}
      </div>
    );
  };
  const sidebarEl = (
      <div
        ref={sidebarSlot}
        className={`key-sidebar-slot ${collapsed ? "collapsed" : ""}`}
        data-side={L.sidebar === "right" ? "right" : "left"}
        data-resizing={sidebarResizing || undefined}
        style={{ "--kx-sidebar-width": `${sidebarSize}px`, ...lightsClear("sidebar") } as React.CSSProperties}
      >
        <aside
          className="key-sidebar key-ui-root"
          style={
            {
              "--workspace-accent": selectedWorkspace?.color || "#64748b",
            } as React.CSSProperties
          }
          inert={collapsed}
          aria-hidden={collapsed}
        >
          {/* The workspace sits in the title bar, between the traffic lights and the toggle. */}
          <div className="kx-sidebar-titlebar">
            <WorkspaceSwitcher
              workspaces={workspaces}
              selectedId={workspaceId}
              openElsewhere={(tabs.windows ?? []).filter((w) => w.windowId !== tabs.windowId).map((w) => w.workspaceId)}
              openRequest={switcherRequest}
              onHome={() => layoutTask(() => shellUi.openHome())}
              onSettings={() => openSettingsTarget({ window: "workspace", section: "workspace" })}
              onSelect={(id, newWindow) =>
                // Choosing the workspace this window already shows goes Home.
                id === tabs.workspaceId && !newWindow ? layoutTask(() => shellUi.openHome()) : void switchWorkspace(id, newWindow)
              }
              onAdd={async () => {
                const added = await api().addWorkspace();
                setWorkspaces(await api().workspaces());
                return added;
              }}
              onSave={async (id, icon, color) => {
                await workspaceAction("workspace.appearance.set", { workspaceId: id, icon, color });
                setWorkspaces(await api().workspaces());
              }}
            />
            {sidebarToggle}
          </div>
          <div className="kx-sidebar-scroll" ref={sidebarScroll}>
            <nav className="kx-nav" aria-label="Main">
              <button className="kx-nav-item kx-search-row" data-command-id="search" disabled={!workspaceId} onClick={() => window.dispatchEvent(new Event("key:search"))}>
                <Icon name="search" />
                <span>Search</span>
                <kbd>⌘⇧F</kbd>
              </button>
            </nav>
            {!workspaceId && (
              <p className="key-sidebar-hint">
                Choose a workspace to see its library and pages.
              </p>
            )}
            {/* Plugins' sections and items: the library, the Inbox, reviews, the Workspace list. */}
            <ContributedSidebar
              cx={{
                invoke,
                workspaceId,
                workspaceName: selectedWorkspace?.name,
                projectId,
                content: activeView?.content as { section?: string } | undefined,
                refreshKey,
                height: sidebarHeight,
                openContent,
                fail: (e) => setError(String(e)),
              }}
            />
          </div>
          <div className="key-sidebar-footer">
            <ContributedHosts slot="sidebar.footer" cx={hostCx} />
            {projectId && (
              <button
                className="kx-nav-item"
                onClick={() =>
                  layoutTask(() => shellUi.linkProjectFolder(workspaceId!, projectId))
                }
              >
                <Icon name="link" />
                <span>Link folder…</span>
              </button>
            )}
            <div className="kx-sidebar-foot-row">
              <button className="kx-nav-item" onClick={() => setSettingsSection("general")}>
                <Icon name="gear" />
                <span>Settings</span>
              </button>
              {(() => {
                const where = selectedWorkspace ? "Stored on this Mac" : `${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"} on this Mac`;
                return (
                  <span className="kx-sidebar-storage" title={where} aria-label={where} role="img">
                    <Icon name="disk" size={13} />
                  </span>
                );
              })()}
            </div>
          </div>
        </aside>
        {!collapsed && (
          <div
            className="kx-sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={SIDEBAR_MIN}
            aria-valuemax={SIDEBAR_MAX}
            aria-valuenow={sidebarSize}
            title="Drag to resize · double-click to reset"
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setSidebarResizing(true);
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              // The sidebar's edge follows the pointer from whichever side it is on.
              const box = e.currentTarget.parentElement!.getBoundingClientRect();
              setSidebarSize(clampSidebar(L.sidebar === "right" ? box.right - e.clientX : e.clientX - box.left));
            }}
            onPointerUp={() => setSidebarResizing(false)}
            onPointerCancel={() => setSidebarResizing(false)}
            onDoubleClick={() => setSidebarSize(SIDEBAR_DEFAULT)}
          />
        )}
      </div>
  );
  const mainEl = (
      <div className="kx-main" data-tabs={L.tabs}>
      {/* One strip per editor group, at the height of the window's title bar. */}
      <div className="key-group-strips" ref={stripsRef}>
        {tabs.groups.map((group, index) => {
          const rect = groupRect(group.id);
          if (!rect) return null;
          const focused = tabs.groups.length < 2 || group.id === tabs.activeGroupId;
          const last = index === tabs.groups.length - 1;
          // The sidebar's toggle, while it is collapsed, sits on the strip next to it.
          const lead = index === 0 && L.sidebar !== "right" && collapsed && !order.includes("tabs") ? sidebarToggle : undefined;
          const stripStyle = { position: "absolute", top: 0, left: rect.x - area.strips, width: rect.width, ...(index === 0 ? lightsClear("main", rect.x) : {}) } as React.CSSProperties;
          const trailing = (
            <div className="key-chrome-layout-controls">
              {/* Share, for whatever the group shows (docs/share.md): the same place on every tab. */}
              {/* Plugins' parts of the title band (the agent's ask field), once per window. */}
              {last && <ContributedHosts slot="app.title" cx={hostCx} />}
              <ShareButton view={tabs.tabs.find((t) => t.id === group.activeTabId)?.views[0]} focused={focused} />
              <button
                title={withShortcut("Split right", "split")}
                aria-label="Split right"
                disabled={tabs.groups.length >= MAX_GROUPS}
                onClick={() => layoutTask(() => shellLayout.splitRight(group.activeTabId))}
              >
                <Icon name="split" />
              </button>
              {/* The inspector (Info, and the agent's tab): the window's right edge. */}
              {last && (
                <button
                  title={inspectorOpen ? "Hide inspector (⇧⌘I)" : "Show inspector (⇧⌘I)"}
                  aria-label={inspectorOpen ? "Hide inspector" : "Show inspector"}
                  aria-pressed={inspectorOpen}
                  onClick={() => setInspectorOpen((o) => !o)}
                >
                  <Icon name="panelRight" />
                </button>
              )}
              {last && L.sidebar === "right" && collapsed && sidebarToggle}
            </div>
          );
          if (L.tabs === "side")
            return (
              <GroupHeader
                key={group.id}
                tab={summaries.get(group.id)?.find((t) => t.active)}
                focused={focused}
                lead={lead}
                trailing={trailing}
                onFocus={() => layoutTask(() => shellLayout.focusGroup(group.id))}
                onMenu={(x, y) => void groupApi(tabs.actionWindowId, group.id).showMenu(x, y)}
                style={stripStyle}
              />
            );
          return (
            <GroupTabStrip
              key={group.id}
              api={groupApi(tabs.actionWindowId, group.id)}
              groupId={group.id}
              tabs={summaries.get(group.id) ?? []}
              first={index === 0}
              focused={focused}
              lone={totalTabs < 2 && (tabs.windowCount ?? 1) < 2}
              style={stripStyle}
              locateDrop={locateDrop}
              onContentDrag={contentDragging}
              onFocusGroup={() => layoutTask(() => shellLayout.focusGroup(group.id))}
              chromeControl={lead}
              trailingControls={trailing}
            />
          );
        })}
      </div>
      <div className="kx-work">
      {dockEls("left")}
      <div className="kx-center">
      {/* Plugins' strips under the title band (the ask field's answers): the panes, and the
          native views laid out in them, start below, so nothing draws over a native page. */}
      <ContributedHosts slot="content.top" cx={hostCx} />
      <div className="key-shell-body key-ui-root">
        <div className="key-content-panes" ref={panesRef}>
          {/* On a card (floating tabs, an inset): each group's content sits on its own. */}
          {chrome.inset > 0 &&
            laidOut.groups.map((g) => {
              const body = groupBody(g, chrome);
              return <div key={`${g.id}-card`} className="kx-group-card" aria-hidden data-focused={tabs.groups.length < 2 || g.id === tabs.activeGroupId || undefined} style={{ left: body.x - area.x, top: body.y - area.y, width: body.width, height: body.height }} />;
            })}
          {tabs.tabs
            .flatMap((t) => [{ view: t.views[0], docked: undefined as string | undefined }, ...(t.panel ? [{ view: t.panel as ViewState, docked: t.views[0]?.id }] : [])])
            .filter(({ view }) => view?.content)
            .map(({ view: v, docked }) => {
              const rect = placed.get(v.id);
              return (
                <div
                  key={v.id}
                  data-content-view={v.id}
                  data-panel={docked ? "" : undefined}
                  className="key-content-pane"
                  tabIndex={-1}
                  hidden={!rect}
                  onPointerDownCapture={() => {
                    if (tabs.activeViewId !== v.id) layoutTask(() => shellUi.show(v.id));
                  }}
                  onFocusCapture={() => {
                    if (tabs.activeViewId !== v.id) layoutTask(() => shellUi.show(v.id));
                  }}
                  style={rect && { left: rect.x - area.x, top: rect.y - area.y, width: rect.width, height: rect.height }}
                >
                  {!!(v.back?.length || v.forward) && (
                    <nav className="key-pane-history" aria-label="History">
                      <button disabled={!v.back?.length} title={v.back?.length ? `Back to ${v.back.at(-1)} (⌘[)` : undefined} aria-label="Back" onClick={() => layoutTask(() => shellLayout.history(v.id, -1))}>
                        <Icon name="chevronRight" size={13} style={{ transform: "scaleX(-1)" }} />
                      </button>
                      <button disabled={!v.forward} title={v.forward ? `Forward to ${v.forward} (⌘])` : undefined} aria-label="Forward" onClick={() => layoutTask(() => shellLayout.history(v.id, 1))}>
                        <Icon name="chevronRight" size={13} />
                      </button>
                      <ol className="key-pane-crumbs">
                        {(v.back ?? []).map((title, i, all) => (
                          <li key={i}>
                            <button onClick={() => { for (let n = 0; n < all.length - i; n++) layoutTask(() => shellLayout.history(v.id, -1)); }}>{title}</button>
                          </li>
                        ))}
                        <li aria-current="page">{v.title.replace(/ •$/, "")}</li>
                      </ol>
                    </nav>
                  )}
                  {(() => {
                    const content = (
                      <WorkspaceContent
                        key={v.nav ?? 0}
                        viewId={v.id}
                        spec={v.content || { section: "sources" }}
                        visible={!!rect}
                        tabs={tabs}
                        docked={docked ? {} : undefined}
                      />
                    );
                    if (!docked) return content;
                    // A reader's panel, framed by the plugin that reads it (a web page's or a PDF's).
                    const host = tabs.tabs.find((t) => t.views[0]?.id === docked)?.views[0]?.content;
                    return (
                      <DockedPanel
                        cx={{
                          viewId: v.id,
                          readerId: docked,
                          host,
                          tab: (v as { tab?: string }).tab,
                          details: content,
                          invoke: api().invoke,
                          onTab: (tab) => layoutTask(() => shellUi.panelTab(docked, tab as ReaderPanelTab)),
                          onPopOut: () => layoutTask(() => shellUi.panelPopOut(docked)),
                          onClose: () => layoutTask(() => shellUi.panelClose(docked)),
                        }}
                      />
                    );
                  })()}
                </div>
              );
            })}
          {/* Browser tabs: what plugins draw over the page (its bar, the Find PDF banner, a
              sign-in card); the page is a native view below. */}
          {tabs.tabs.map((t) => {
            const v = t.views[0];
            const rect = v?.web && placed.get(v.id);
            if (!v?.web || !rect) return null;
            return (
              <WebChrome
                key={v.id}
                cx={{
                  viewId: v.id,
                  web: v.web as unknown as Record<string, unknown>,
                  rect: { left: rect.x - area.x, top: rect.y - area.y, width: rect.width, height: rect.height },
                  task: layoutTask,
                  history: (step) => shellLayout.history(v.id, step),
                }}
              />
            );
          })}
          {error && (
            <div className="key-shell-error" role="alert">
              <span>{error}</span>
              <Button onClick={() => setError("")}>Dismiss</Button>
            </div>
          )}
        </div>
      </div>
      {/* Plugins' cards under the content (a bulk run's progress): the panes, and the native
          views laid out in them, end above. */}
      <ContributedHosts slot="content.tray" cx={hostCx} />
      {L.panels === "bottom" && panelsEl}
      {drawerEl}
      </div>
      {dockEls("right")}
      </div>
      </div>
  );
  return (
    <div
      className="key-shell"
      data-sidebar={sidebarCollapsed ? "collapsed" : "open"}
      data-inbox-drop={inboxDrop || undefined}
      // Files and links dropped where nothing else takes them go where a plugin's window drop
      // target says (the files plugin: the library's Inbox, or the workspace's Documents folder
      // for Word, OpenDocument, RTF and PowerPoint files).
      onDragOverCapture={inboxPassed.capture}
      onDragOver={(e) => {
        inboxPassed.took(e);
        const target = !e.defaultPrevented && workspaceId ? windowDropFor(e.dataTransfer) : undefined;
        if (!target) return setInboxDrop(false);
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setInboxDrop(target.kind);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setInboxDrop(false)}
      onDrop={(e) => {
        setInboxDrop(false);
        const target = !e.defaultPrevented && workspaceId ? windowDropFor(e.dataTransfer) : undefined;
        if (!target || !workspaceId) return;
        e.preventDefault();
        target.binding.drop({ ...hostCx, workspaceId }, e.dataTransfer, { alwaysAsk: e.altKey });
      }}
    >
      <GlobalDrawerHost />
      <TabSwitcher tabs={tabs.tabs} groups={tabs.groups.map((g) => g.id)} />
      <ItemLayer />
      <ContributedHosts slot="app.start" cx={hostCx} />
      <CommandCenter
        viewId={activeView?.id}
        keyboard={prefs?.settings.keyboard}
        invoke={invoke}
        workspaceId={workspaceId}
        section={section}
        commands={[
          // Plugins' rows that lead the list (new note, the library, reviews), then the window's own.
          ...paletteRows.lead,
          { id: "inspector", label: inspectorOpen ? "Hide inspector" : "Show inspector", icon: "panelRight", run: () => setInspectorOpen((o) => !o) },
          { id: "sidebar", label: collapsed ? "Show sidebar" : "Hide sidebar", icon: "sidebar", run: toggleSidebar },
          // The layout (Settings › Appearance › Layout), a step at a time.
          { id: "layout.sidebar-side", label: L.sidebar === "right" ? "Move sidebar to the left" : "Move sidebar to the right", icon: "sidebar", keywords: "toggle sidebar side layout left right", run: () => setLayout({ sidebar: L.sidebar === "right" ? "left" : "right" }) },
          { id: "layout.vertical-tabs", label: L.tabs === "side" ? "Show tabs along the top" : "Show tabs down the side", icon: "tabs", keywords: "toggle vertical tabs layout side list", run: () => setLayout({ tabs: L.tabs === "side" ? "top" : "side" }) },
          { id: "layout.activity-bar", label: L.activityBar === "off" ? "Show the activity bar" : "Hide the activity bar", icon: "layout", keywords: "toggle activity bar layout icons column vs code", run: () => setLayout({ activityBar: L.activityBar === "off" ? (L.sidebar === "right" ? "right" : "left") : "off" }) },
          { id: "layout.floating-tabs", label: L.tabStyle === "floating" ? "Attach tabs to the strip" : "Float tabs on cards", icon: "tabs", keywords: "toggle floating tabs style rounded padding cards layout", run: () => setLayout({ tabStyle: L.tabStyle === "floating" ? "attached" : "floating" }) },
          { id: "layout.inspector-side", label: L.inspector === "right" ? "Move inspector to the left" : "Move inspector to the right", icon: "panelRight", keywords: "toggle inspector side layout", run: () => setLayout({ inspector: L.inspector === "right" ? "left" : "right" }) },
          { id: "layout.panels", label: L.panels === "bottom" ? "Dock panels at the side" : "Dock panels at the bottom", icon: "panelRight", keywords: "agent panel dock bottom side layout", run: () => setLayout({ panels: L.panels === "bottom" ? "right" : "bottom" }) },
          { id: "layout.status-bar", label: L.statusBar ? "Hide the status bar" : "Show the status bar", icon: "layout", keywords: "toggle status bar layout", run: () => setLayout({ statusBar: !L.statusBar }) },
          { id: "layout.customise-sidebar", label: "Customise Sidebar…", icon: "layout", keywords: "sidebar sections order hide show pin quick actions", run: () => customiseBar("sidebar") },
          { id: "layout.customise-bottom-bar", label: "Customise Bottom Bar…", icon: "layout", keywords: "status bar bottom items order hide show pin quick actions", run: () => customiseBar("bottomBar") },
          { id: "layout.settings", label: "Layout settings…", icon: "layout", keywords: "layout presets shell composition classic focus compact vertical tabs activity bar", run: () => setSettingsSection("layout") },
          { id: "split", label: "Split right", icon: "split", run: () => tabs.activeTabId ? layoutTask(() => shellLayout.splitRight(tabs.activeTabId)) : layoutTask(() => shellUi.splitRight()) },
          { id: "capture", label: "Quick capture", icon: "quickCapture", run: () => layoutTask(() => shellUi.quickCapture()) },
          { id: "settings", label: "Key Settings", icon: "gear", run: () => setSettingsSection("general") },
          { id: "workspace-settings", label: "Workspace settings…", icon: "workspace", run: () => openSettingsTarget({ window: "workspace", section: "workspace" }) },
          { id: "shortcuts", label: "Keyboard shortcuts", icon: "keyboard", run: () => window.dispatchEvent(new CustomEvent("key:shortcuts")) },
          { id: "all-tabs", label: "Show all tabs", icon: "tabs", keywords: "switch tab overview open tabs", run: () => setTimeout(() => layoutTask(() => shellUi.tabSwitcher("open"))) },
          // The rest of the rows plugins contribute to the palette (contributions/menus.ts).
          ...paletteRows.rest,
        ]}
      />
      {customising && (
        <CustomiseBars bar={customising} layout={shell} workspaceId={workspaceId} workspaceName={selectedWorkspace?.name} choose={chooseLayout} onClose={() => setCustomising(undefined)} />
      )}
      {prefs && workspaceSettings && !welcome && workspaces.length > 0 && (
        <WorkspaceSettings
          section={workspaceSettings.section}
          onSection={(section) => setWorkspaceSettings((s) => s && { ...s, section })}
          workspaceId={workspaceSettings.workspaceId ?? workspaceId ?? workspaces[0].id}
          onWorkspace={(id) => setWorkspaceSettings((s) => s && { ...s, workspaceId: id })}
          invoke={invoke}
          workspaces={workspaces}
          settings={prefs.settings}
          info={prefs.info}
          onSettings={updatePrefs}
          onClose={() => setWorkspaceSettings(undefined)}
          onWorkspacesChanged={refreshWorkspaces}
          onRemoved={(shown) => setWorkspaceSettings((s) => s && { ...s, workspaceId: shown, section: "workspace" })}
        />
      )}
      {prefs && settingsSection && !welcome && (
        <Settings
          section={settingsSection}
          onSection={setSettingsSectionState}
          invoke={invoke}
          workspaceId={workspaceId}
          workspaces={workspaces}
          settings={prefs.settings}
          info={prefs.info}
          onSettings={updatePrefs}
          onClose={() => setSettingsSection(undefined)}
          onShowWelcome={() => {
            setSettingsSection(undefined);
            setWelcome(true);
          }}
          onOpenLibrary={(id) => {
            setSettingsSection(undefined);
            if (id === tabs.workspaceId) openContent({ section: "sources", workspaceId: id });
            else void switchWorkspace(id);
          }}
          onWorkspacesChanged={refreshWorkspaces}
        />
      )}
      {prefs && welcome && (
        <Onboarding
          invoke={invoke}
          workspaces={workspaces}
          info={prefs.info}
          theme={prefs.settings.theme}
          onTheme={(theme) => updatePrefs({ theme })}
          autoDownload={prefs.settings.modelsAutoDownload !== false}
          onAutoDownload={(modelsAutoDownload) => updatePrefs({ modelsAutoDownload })}
          onFinish={(id) => {
            setWelcome(false);
            updatePrefs({ onboarded: true });
            refreshWorkspaces();
            if (id && id !== tabs.workspaceId) void switchWorkspace(id);
            else if (id) openContent({ section: "sources", workspaceId: id });
          }}
        />
      )}
      {renderOrder.map((column) => (
        <Fragment key={column}>
          {column === "activity" && activityEl}
          {column === "sidebar" && sidebarEl}
          {column === "tabs" && sideTabsEl}
          {column === "main" && mainEl}
        </Fragment>
      ))}
      {/* Sashes between groups: drag to resize the two beside it, double-click to even all out. */}
      {laidOut.sashes.map((sash) => {
        const sizes = () => dragSizes ?? tabs.groups.map((g) => g.size);
        const resize = (next: number[], done = false) => {
          setDragSizes(next);
          if (done) layoutTask(() => shellLayout.resize(tabs.groups.map(group => group.id), next, true));
          else sendSash(() => void shellLayout.resize(tabs.groups.map(group => group.id), next, false));
        };
        const left = tabs.groups[sash.index],
          share = sizes()[sash.index] / (sizes().reduce((a, b) => a + b, 0) || 1);
        return (
          <div
            key={`${left?.id}-sash`}
            className="key-group-sash"
            role="separator"
            aria-label="Resize groups"
            aria-orientation="vertical"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
            title="Drag to resize · double-click to make all groups the same width"
            tabIndex={0}
            data-sash-index={sash.index}
            style={{ left: sash.x, top: sash.y, width: sash.width, height: sash.height }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              sashDragging.current = true;
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(dragGroupSash(sizes(), sash.index, e.clientX - area.x, contentWidth));
            }}
            onPointerUp={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              e.currentTarget.releasePointerCapture(e.pointerId);
              sashDragging.current = false;
              resize(sizes(), true);
            }}
            onPointerCancel={() => {
              sashDragging.current = false;
              setDragSizes(undefined);
            }}
            onDoubleClick={() => layoutTask(() => shellLayout.equalize())}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const at = laidOut.groups[sash.index + 1].x - area.x - GROUP_GAP + (e.key === "ArrowLeft" ? -1 : 1) * SASH_STEP * contentWidth;
              resize(dragGroupSash(sizes(), sash.index, at, contentWidth), true);
            }}
          />
        );
      })}
      {/* A reader's panel: the sash between them sets the panel's share of the tab. */}
      {panels.map((p) => {
        const ratioAt = (x: number) => (p.body.x + p.body.width - x - GROUP_GAP) / Math.max(1, p.body.width - 2 * GROUP_GAP);
        const resize = (ratio: number, done = false) => {
          const clamped = Math.min(0.8, Math.max(0.2, ratio));
          setDragPanel({ tabId: p.tabId, viewId: p.readerId, ratio: clamped });
          if (done) layoutTask(() => shellUi.panelResize(p.readerId, clamped, true));
          else sendSash(() => void shellUi.panelResize(p.readerId, clamped));
        };
        return (
          <div
            key={`${p.tabId}-panel-sash`}
            className="key-group-sash key-panel-sash"
            role="separator"
            aria-label="Resize details and notes"
            aria-orientation="vertical"
            aria-valuemin={20}
            aria-valuemax={80}
            aria-valuenow={Math.round(p.ratio * 100)}
            title="Drag to resize · double-click to reset"
            tabIndex={0}
            style={{ left: p.sash.x, top: p.sash.y, width: p.sash.width, height: p.sash.height }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              sashDragging.current = true;
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(ratioAt(e.clientX));
            }}
            onPointerUp={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              e.currentTarget.releasePointerCapture(e.pointerId);
              sashDragging.current = false;
              resize(ratioAt(e.clientX), true);
            }}
            onPointerCancel={() => {
              sashDragging.current = false;
              setDragPanel(undefined);
            }}
            onDoubleClick={() => resize(0.4, true)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              resize(p.ratio + (e.key === "ArrowLeft" ? SASH_STEP : -SASH_STEP), true);
            }}
          />
        );
      })}
      {dragFrames.map((frame) => (
        <img
          key={frame.id}
          className="key-native-overlay-frame"
          alt=""
          draggable={false}
          src={frame.image}
          style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
        />
      ))}{" "}
      <StatusBar
        invoke={invoke}
        workspaceId={workspaceId}
        workspaceName={selectedWorkspace?.name}
        workspaces={workspaces}
        activeViewId={tabs.activeViewId}
        onOpenWorkspace={() => setSwitcherRequest((n) => n + 1)}
        onOpenLibrary={() => openContent({ section: "sources", workspaceId })}
      />
      <ShareHost invoke={invoke} views={() => tabs.tabs.flatMap((t) => [t.views[0], ...(t.panel ? [t.panel as ViewState] : [])])} activeViewId={tabs.activeViewId} />
      <ContributedHosts slot="app.end" cx={hostCx} />
      {dialog && (
        <GlobalDialog label={dialog === "project" ? "New project" : "Link a folder"} onClose={()=>setDialog(null)}>
          <form
            className="key-shell-dialog"
            onSubmit={(e) => {
              e.preventDefault();
              if (!workspaceId) return;
              void task(async () => {
                if (dialog === "project") {
                  const p = await libraryAction("library.project.create", { workspaceId, name: dialogValue });
                  chooseScope(workspaceId, p.id);
                } else {
                  const folder = await libraryAction("library.projectFolders.link", { workspaceId, projectId: projectId!, path: dialogValue });
                  await libraryAction("library.projectFolders.scan", { workspaceId, id: folder.id });
                }
                setDialog(null);
                setRefreshKey((k) => k + 1);
              });
            }}
          >
            <h2>{dialog === "project" ? "New project" : "Link a folder"}</h2>
            <p>
              {dialog === "project"
                ? "Projects are subfolders and filtered views of this workspace."
                : "Files stay in their original folder. Their metadata is added to this project and supported sources are indexed."}
            </p>
            <label>
              {dialog === "project" ? "Project name" : "Absolute folder path"}
              <Input
                autoFocus
                required
                value={dialogValue}
                onChange={(e) => setDialogValue(e.target.value)}
              />
            </label>
            <div>
              <Button type="button" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit">
                {dialog === "project" ? "Create project" : "Link and scan"}
              </Button>
            </div>
          </form>
        </GlobalDialog>
      )}
      {/* F10: the one polite and one assertive live region every announce() speaks through. */}
      <LiveRegions />
    </div>
  );
}
