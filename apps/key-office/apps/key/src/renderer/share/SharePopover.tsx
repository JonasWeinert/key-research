// Share: one button in every editor group's tab strip (beside Split Right) and one popover for
// every kind of content (docs/share.md). The popover's sections come from the providers
// (registry.ts, providers.ts) for what the tab shows or what is selected; it hangs under the
// button, or at the point a menu was opened, over native views as well (they stand still as
// pictures while it is open, as under the status bar's popovers).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { Icon, type IconName } from "../icons";
import { bridge, type Invoke } from "../library-api";
import { selectedItems, useSelectedItems } from "../item-ui";
import { toast } from "../item-actions";
import { canShare, shareSections, type ShareAction, type ShareKind, type ShareSection, type ShareTarget } from "./registry";
import { installShareProviders } from "./providers";
import { isListView, OPEN_SHARE, openShare, resolveTarget, targetForView, type ShareableView, type ShareRequest } from "./share";
import "./share.css";

installShareProviders();

/** The current selection in a view, when that view is a list. */
const currentSelection = (view: ShareableView | undefined) => (isListView(view) ? selectedItems() : []);

type Frame = { id: string; x: number; y: number; width: number; height: number; image: string };

const KIND: Record<ShareKind, { label: string; icon: IconName }> = {
  pdf: { label: "PDF", icon: "filePdf" },
  document: { label: "Document", icon: "doc" },
  presentation: { label: "Presentation", icon: "fileSlides" },
  note: { label: "Note", icon: "note" },
  source: { label: "Source", icon: "books" },
  items: { label: "Selection", icon: "copy" },
  web: { label: "Web page", icon: "globe" },
  canvas: { label: "Canvas", icon: "canvas" },
  entity: { label: "Page", icon: "doc" },
  file: { label: "File", icon: "doc" },
  collection: { label: "Collection", icon: "folder" },
  library: { label: "Library", icon: "books" },
  highlights: { label: "Highlights", icon: "quote" },
  review: { label: "Review", icon: "doc" },
  other: { label: "", icon: "share" },
};

/** The tab strip's Share button for a group's shown view. */
export function ShareButton({ view, focused }: { view: ShareableView | undefined; focused: boolean }) {
  // A list's selection counts only in the focused group (the selection is the window's).
  const selection = useSelectedItems();
  const target = useMemo(() => targetForView(view, focused ? currentSelection(view) : []), [view, focused, selection]);
  const enabled = canShare(target);
  return (
    <button
      type="button"
      className="kx-share-button"
      data-share-view={view?.id}
      data-share-focused={focused ? "" : undefined}
      title={enabled ? "Share (⌥⌘S)" : "Nothing to share here"}
      aria-label="Share"
      aria-haspopup="dialog"
      disabled={!enabled}
      onClick={(e) => target && openShare({ target, anchor: e.currentTarget })}
    >
      <Icon name="share" />
    </button>
  );
}

/** The window's one Share popover (mounted by App). ⌥⌘S, File › Share… and a tab's menu come
 *  from main as a "share" event: for a view (a tab's menu, at its point) or the focused one. */
export function ShareHost({ invoke, views, activeViewId }: { invoke: Invoke; views: () => (ShareableView | undefined)[]; activeViewId?: string }) {
  const [request, setRequest] = useState<ShareRequest & { key: number }>();
  const keyRef = useRef(0);
  const live = useRef({ views, activeViewId });
  live.current = { views, activeViewId };
  useEffect(() => {
    const open = (e: Event) => {
      const detail = (e as CustomEvent<ShareRequest>).detail;
      if (detail?.target) setRequest({ ...detail, key: ++keyRef.current });
    };
    window.addEventListener(OPEN_SHARE, open);
    const off = bridge().on("share", (value) => {
      const p = (value ?? {}) as { viewId?: string; x?: number; y?: number };
      const id = p.viewId || live.current.activeViewId;
      const view = live.current.views().find((v) => v?.id === id);
      const target = targetForView(view, id === live.current.activeViewId ? currentSelection(view) : []);
      if (!target || !canShare(target)) return toast("There is nothing to share here");
      const at = Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: Number(p.x), y: Number(p.y) } : undefined;
      // From the keyboard or the menu bar: under that tab's Share button.
      const anchor = at ? null : (document.querySelector<HTMLElement>(`.kx-share-button[data-share-view="${CSS.escape(id ?? "")}"]`) ?? document.querySelector<HTMLElement>(".kx-share-button[data-share-focused]"));
      openShare({ target, anchor, at });
    });
    return () => {
      window.removeEventListener(OPEN_SHARE, open);
      off();
    };
  }, []);
  if (!request) return null;
  // A tab's title as it is now (a new document is named after its first line as it is written).
  const viewTitle = request.target.viewId ? views().find((v) => v?.id === request.target.viewId)?.title.replace(/ •$/, "") : undefined;
  return <SharePopover key={request.key} request={request} invoke={invoke} viewTitle={viewTitle} onClose={() => setRequest(undefined)} />;
}

function SharePopover({ request, invoke, viewTitle, onClose }: { request: ShareRequest; invoke: Invoke; viewTitle?: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(request.anchor ?? null);
  const [target, setTarget] = useState<ShareTarget>(request.target);
  const [resolved, setResolved] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  useDismiss(true, { refs: [box, anchorRef], onDismiss: onClose, scroll: false });
  useEffect(() => {
    let live = true;
    void resolveTarget(request.target, invoke)
      .then((t) => live && setTarget(t))
      .finally(() => live && setResolved(true));
    return () => {
      live = false;
    };
  }, [request.target, invoke]);
  const frames = useNativeFrames();
  const sections = useMemo(() => shareSections(target), [target]);
  const [place, setPlace] = useState<{ left: number; top: number; origin: string }>();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const rect = request.anchor?.getBoundingClientRect();
    if (rect) {
      // Under the button, its trailing edge on the button's (it sits at the strip's end).
      const left = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8));
      setPlace({ left, top: Math.min(rect.bottom + 6, innerHeight - height - 8), origin: "top right" });
    } else {
      const at = request.at ?? { x: innerWidth / 2 - width / 2, y: 80 };
      setPlace({ left: Math.max(8, Math.min(at.x, innerWidth - width - 8)), top: Math.max(8, Math.min(at.y, innerHeight - height - 8)), origin: "top left" });
    }
  }, [request, sections, expanded]);
  // The first action takes the focus, so the keyboard can go straight on.
  useEffect(() => {
    if (resolved) box.current?.querySelector<HTMLButtonElement>("button[data-share-action]:not(:disabled)")?.focus();
  }, [resolved]);

  const run = async (action: ShareAction, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const at = { x: rect.left, y: rect.bottom };
    setBusy(action.id);
    // The popover goes first: the share sheet, a save panel or a sheet takes over from it.
    onClose();
    try {
      await action.run({ at, workspaceId: target.workspaceId });
    } finally {
      setBusy(undefined);
    }
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>("button[data-share-action]:not(:disabled), button[data-share-more]") ?? [])];
    if (!all.length) return;
    e.preventDefault();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? (i + 1) % all.length : (i - 1 + all.length) % all.length;
    all[next]?.focus();
  };
  const kind = KIND[target.kind] ?? KIND.other;
  const title = (target.kind !== "items" && target.kind !== "library" && viewTitle) || target.title;
  const subtitle = [kind.label, target.path ? target.path.split("/").pop() : target.url ? hostOf(target.url) : undefined].filter((s) => s && s !== title).join(" · ");
  return createPortal(
    <>
      {frames.map((frame) => (
        <img key={frame.id} className="key-native-overlay-frame" alt="" draggable={false} src={frame.image} style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />
      ))}
      <div
        ref={box}
        className="kx-share"
        role="dialog"
        aria-label={`Share “${title}”`}
        data-share-kind={target.kind}
        data-share-ready={resolved ? "" : undefined}
        style={{ left: place?.left ?? -9999, top: place?.top ?? -9999, transformOrigin: place?.origin }}
        onKeyDown={onKeyDown}
      >
        <header className="kx-share-head">
          <span className="kx-share-badge" aria-hidden>
            <Icon name={kind.icon} size={18} />
          </span>
          <span className="kx-share-titles">
            <strong className="kx-share-title">{title}</strong>
            {subtitle && <span className="kx-share-sub">{subtitle}</span>}
          </span>
        </header>
        {sections.map((section) => (
          <Section
            key={section.id}
            section={section}
            open={expanded.has(section.id)}
            onMore={() => setExpanded((s) => new Set(s).add(section.id))}
            busy={busy}
            onRun={(action, el) => void run(action, el)}
          />
        ))}
        {!sections.length && <p className="kx-share-empty">{resolved ? "Nothing here can be shared." : "…"}</p>}
      </div>
    </>,
    document.body,
  );
}

function Section({ section, open, onMore, busy, onRun }: { section: ShareSection; open: boolean; onMore: () => void; busy?: string; onRun: (action: ShareAction, el: HTMLElement) => void }) {
  const shown = open ? section.actions : section.actions.filter((a) => !a.secondary);
  const hidden = section.actions.length - shown.length;
  const id = `kx-share-${section.id}`;
  if (section.id === "send")
    return (
      <section className="kx-share-section is-send" aria-labelledby={id}>
        <h3 id={id}>{section.title}</h3>
        <div className="kx-share-tiles">
          {shown.map((action) => (
            <button key={action.id} type="button" className="kx-share-tile" data-share-action={action.id} disabled={action.disabled || busy === action.id} title={action.detail} onClick={(e) => onRun(action, e.currentTarget)}>
              <span className="kx-share-tile-icon">
                <Icon name={action.icon} size={20} />
              </span>
              <span className="kx-share-tile-label">{action.label}</span>
            </button>
          ))}
        </div>
      </section>
    );
  return (
    <section className={`kx-share-section is-${section.id}`} aria-labelledby={id}>
      <h3 id={id}>{section.title}</h3>
      <div className="kx-share-rows" role="group" aria-labelledby={id}>
        {shown.map((action) => (
          <button key={action.id} type="button" className="kx-share-row" data-share-action={action.id} disabled={action.disabled || busy === action.id} onClick={(e) => onRun(action, e.currentTarget)}>
            <Icon name={action.icon} size={15} />
            <span className="kx-share-row-text">
              <span className="kx-share-row-label">{action.label}</span>
              {action.detail && <span className="kx-share-row-detail">{action.detail}</span>}
            </span>
            {action.shortcut && <kbd>{action.shortcut}</kbd>}
          </button>
        ))}
        {hidden > 0 && (
          <button type="button" className="kx-share-row is-more" data-share-more={section.id} aria-expanded={false} onClick={onMore}>
            <Icon name="chevronRight" size={12} />
            <span className="kx-share-row-text">
              <span className="kx-share-row-label">{section.id === "export" ? `More formats (${hidden})` : `More (${hidden})`}</span>
            </span>
          </button>
        )}
      </div>
    </section>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
};

/** Native views (a PDF, a web page) draw above the shell: while the popover is open they stand
 *  still as pictures, so it can hang over them. */
function useNativeFrames() {
  const [frames, setFrames] = useState<Frame[]>([]);
  useEffect(() => {
    const id = `share-${crypto.randomUUID()}`;
    let open = true;
    void (bridge().tabAction?.("global-overlay-open", { id }) as Promise<{ frames?: Frame[] }> | undefined)?.then((r) => open && setFrames(r?.frames ?? [])).catch(() => {});
    const off = bridge().on("global-overlay-frames", (value) => {
      const result = value as { id: string; frames: Frame[] };
      if (result.id === id) setFrames(result.frames);
    });
    return () => {
      open = false;
      off();
      void bridge().tabAction?.("global-overlay-close", { id })?.catch(() => {});
    };
  }, []);
  return frames;
}
