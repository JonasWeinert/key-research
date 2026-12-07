// Guidance, in layers: a Hint (one plain sentence that is always there), an Explain popover
// one click away (what it is, how to, an example, what leaves this Mac), an EmptyState for
// an empty view, and a FirstUseTip that points out an easy-to-miss feature once. Every text
// comes from help-content.ts by id, or from the plugin package that contributed it
// (`contributeHelp`); a package's entry that is not there draws nothing. Styles in explain.css.
//
//   <Hint help="settings.services.intro" />
//   <Explain help="settings.services.api-key" />            an (i) button
//   <Explain help="settings.services.api-key" label />      "What is an API key?" as a link
//   <EmptyState help="empty.inbox" icon="inbox" action={{ label: "Add a feed…", onClick }} learnMore="feeds.what" />
//   <FirstUseTip help="tip.inbox-keys" anchor={ref} />      once, beside `anchor`
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { Icon, type IconName } from "./icons";
import { allHelp, helpEntry, type EmptyEntry, type EmptyId, type ExplainEntry, type ExplainId, type HintEntry, type HintId, type TermEntry, type TipEntry, type TipId } from "./help-content";
import "./menu.css";
import "./explain.css";
import { shellUi } from "./actions-shell";

type Shell = { tabAction?: (action: string, payload?: unknown) => Promise<unknown>; automation?: boolean };
const shell = () => (window as unknown as { key?: Shell }).key;

/** Opens a help link in Key's browser; a sheet that shows help (Settings) closes on the event. */
export function openHelpLink(url: string) {
  void shellUi.openUrl({ url }).catch(() => {});
  window.dispatchEvent(new CustomEvent("key:help-navigated", { detail: { url } }));
}

/** One plain sentence under a control or a heading. Pass `id` to point aria-describedby at it. */
export function Hint({ help, id, className }: { help: HintId; id?: string; className?: string }) {
  const entry = helpEntry(help) as HintEntry | undefined;
  if (!entry) return null;
  return (
    <p className={`kx-hint ${className ?? ""}`} id={id}>
      {entry.text}
    </p>
  );
}

/** An (i) button, or with `label` a "What is …?" link, that opens a compact explanation.
 *  The (i) is named "Explain" and described by the explainer's title ("Explain, button,
 *  What is library access?"), so it never shares a name with the control it explains. */
export function Explain({ help, label, className, actions }: { help: ExplainId; label?: boolean | string; className?: string; actions?: Array<{ label: string; run(): void | Promise<void> }> }) {
  const entry = helpEntry(help) as ExplainEntry | undefined;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  if (!entry) return null;
  const text = typeof label === "string" ? label : entry.title;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`${label ? "kx-explain-link" : "kx-explain-trigger"} ${className ?? ""}`}
        aria-label={label ? undefined : "Explain"}
        aria-description={label ? undefined : entry.title}
        title={label ? undefined : entry.title}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        data-help={help}
        onClick={(e) => {
          e.stopPropagation();
          // macOS does not focus a clicked button; Escape gives focus back to it.
          e.currentTarget.focus({ preventScroll: true });
          setOpen((v) => !v);
        }}
      >
        <Icon name="info" size={label ? 11 : 12} aria-hidden="true" />
        {label && <span>{text}</span>}
      </button>
      {open && <ExplainPopover id={popoverId} entry={entry} help={help} anchor={trigger} actions={actions} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExplainPopover({
  id,
  entry,
  help,
  anchor,
  actions,
  onClose,
}: {
  id: string;
  entry: ExplainEntry;
  help: string;
  anchor: RefObject<HTMLElement | null>;
  actions?: Array<{ label: string; run(): void | Promise<void> }>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState(false);
  const titleId = `${id}-title`;
  // Under its ⓘ (above when there is no room), kept on screen and following it as the page scrolls.
  useAnchoredOverlay(true, ref, anchor, { gap: 6, onPlace: () => setPlaced(true) });
  // Focus moves in once it is placed (a hidden element takes no focus), so screen readers
  // read it; the dismiss layer gives focus back to the trigger on Escape.
  useEffect(() => {
    if (placed) ref.current?.focus({ preventScroll: true });
  }, [placed]);
  useDismiss(placed, { refs: [ref, anchor], anchor, onDismiss: onClose });
  return createPortal(
    <div
      ref={ref}
      id={id}
      className="kx-explain-popover"
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-help={help}
    >
      <header>
        <h4 id={titleId}>{entry.title}</h4>
        <button type="button" className="kx-explain-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" size={9} />
        </button>
      </header>
      {entry.body.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {entry.steps && (
        <>
          <h5>How to</h5>
          <ol>
            {entry.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </>
      )}
      {entry.example && (
        <>
          <h5>Example</h5>
          <pre className="kx-explain-example">{entry.example}</pre>
        </>
      )}
      {entry.links?.map((link) => (
        <button
          key={link.url}
          type="button"
          className="kx-explain-open"
          onClick={() => {
            onClose();
            openHelpLink(link.url);
          }}
        >
          {link.label}
          <Icon name="arrowRight" size={10} />
        </button>
      ))}
      {actions?.map((action) => (
        <button
          key={action.label}
          type="button"
          className="kx-explain-open"
          onClick={() => {
            onClose();
            void action.run();
          }}
        >
          {action.label}
        </button>
      ))}
      {entry.privacy && (
        <p className="kx-explain-privacy">
          <Icon name="lock" size={11} aria-hidden="true" />
          <span>
            <strong>What leaves this Mac: </strong>
            {entry.privacy}
          </span>
        </p>
      )}
    </div>,
    document.body,
  );
}

/** An empty view: what this place is, what to do, the action that does it. */
export function EmptyState({
  help,
  icon,
  action,
  secondary,
  learnMore,
  compact,
  className,
}: {
  help: EmptyId;
  icon: IconName;
  action?: { label: string; onClick: () => void; icon?: IconName };
  secondary?: ReactNode;
  learnMore?: ExplainId;
  compact?: boolean;
  className?: string;
}) {
  const entry = helpEntry(help) as EmptyEntry | undefined;
  if (!entry) return null;
  return (
    <div className={`kx-empty-state ${className ?? ""}`} data-compact={compact || undefined} data-help={help}>
      <span className="kx-empty-state-icon" aria-hidden="true">
        <Icon name={icon} size={compact ? 18 : 22} />
      </span>
      <h2>{entry.title}</h2>
      <p>{entry.what}</p>
      <p className="kx-empty-state-todo">{entry.todo}</p>
      {(action || secondary || learnMore) && (
        <div className="kx-empty-state-actions">
          {action && (
            <button type="button" className="kx-button-primary" onClick={action.onClick}>
              {action.icon && <Icon name={action.icon} size={12} />}
              {action.label}
            </button>
          )}
          {secondary}
          {learnMore && <Explain help={learnMore} label="Learn more" />}
        </div>
      )}
    </div>
  );
}

// ── First-use tips ────────────────────────────────────────────────────────────────────────
// Which tips were seen, remembered for the whole app in its settings (main keeps them, so
// they survive a cleared profile storage and every view agrees; views hear `tips-changed`).
// Local storage is only this view's quick copy until the settings answer. Automated runs
// see none unless asked.
const TIPS_KEY = "key.tips";
interface TipsState {
  seen: string[];
  off: boolean;
}
let tipsCache: TipsState | undefined;
const tipListeners = new Set<() => void>();
function readTips(): TipsState {
  if (tipsCache) return tipsCache;
  try {
    const raw = JSON.parse(localStorage.getItem(TIPS_KEY) || "{}") as Partial<TipsState>;
    tipsCache = { seen: Array.isArray(raw.seen) ? raw.seen.filter((s) => typeof s === "string") : [], off: raw.off === true };
  } catch {
    tipsCache = { seen: [], off: false };
  }
  return tipsCache;
}
type TipsBridge = {
  appSettings?: () => Promise<{ settings?: { tips?: TipsState } } | undefined>;
  setAppSettings?: (patch: { tips: TipsState }) => Promise<unknown>;
  on?: (event: string, listener: (value: unknown) => void) => () => void;
};
const tipsBridge = () => (typeof window === "undefined" ? undefined : (window as unknown as { key?: TipsBridge }).key);
function keepTips(next: TipsState) {
  tipsCache = next;
  try {
    localStorage.setItem(TIPS_KEY, JSON.stringify(next));
  } catch {
    /* only the quick copy */
  }
  tipListeners.forEach((fn) => fn());
}
function writeTips(next: TipsState) {
  keepTips(next);
  void tipsBridge()?.setAppSettings?.({ tips: next })?.catch(() => {});
}
// The app's settings are the record: take them (with anything this view saw meanwhile).
const loadTips = () => {
  const bridge = tipsBridge();
  if (!bridge?.appSettings) return;
  void bridge
    .appSettings()
    .then((settings) => {
      const stored = settings?.settings?.tips;
      if (!stored) return;
      const local = readTips();
      const seen = [...new Set([...stored.seen, ...local.seen])];
      const merged = { seen, off: stored.off };
      keepTips(merged);
      if (seen.length !== stored.seen.length) writeTips(merged);
    })
    .catch(() => {});
  bridge.on?.("tips-changed", (value) => {
    const next = value as TipsState | undefined;
    if (next && Array.isArray(next.seen)) keepTips({ seen: next.seen, off: next.off === true });
  });
};
if (typeof window !== "undefined") loadTips();
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== TIPS_KEY) return;
    tipsCache = undefined;
    tipListeners.forEach((fn) => fn());
  });
const subscribeTips = (fn: () => void) => {
  tipListeners.add(fn);
  return () => void tipListeners.delete(fn);
};
export const useTips = () => useSyncExternalStore(subscribeTips, readTips);
export const markTipSeen = (id: TipId) => {
  const state = readTips();
  if (!state.seen.includes(id)) writeTips({ ...state, seen: [...state.seen, id] });
};
/** Settings › General: show tips at all, and show the seen ones again. */
export const setTipsShown = (shown: boolean) => writeTips({ ...readTips(), off: !shown });
export const resetTips = () => writeTips({ seen: [], off: false });

const TIP_SIDE: Record<string, string> = { bottom: "below", top: "above", right: "right", left: "left" };

// One tip on screen at a time: the first to ask holds it.
let showing: string | null = null;

// In-context cards appear on their own at most once a session (this window's life), and never
// while the person reads or types: Help (renderer/help) says when they are busy, which card may
// still show, and which lesson a tip's "Show me" opens.
let sessionCard: string | null = null;
/** Takes this session's one card for `id`; false when another card had it. */
export const claimSessionCard = (id: string) => {
  if (sessionCard && sessionCard !== id) return false;
  sessionCard = id;
  return true;
};
let tipHelp: { busy?: () => boolean; lesson?: (tip: string) => (() => void) | undefined } = {};
export const setTipHelp = (next: typeof tipHelp) => void (tipHelp = next);

/** A coach mark beside `anchor` (a ref or a selector), shown once per feature until dismissed.
 *  It never blocks: it sits beside the feature, and using the feature also dismisses it. */
export function FirstUseTip({ help, anchor, when = true, side = "below", delay = 900 }: { help: TipId; anchor: RefObject<Element | null> | string; when?: boolean; side?: "below" | "above" | "right"; delay?: number }) {
  const tips = useTips();
  const entry = helpEntry(help) as TipEntry;
  const eligible = when && !tips.off && !tips.seen.includes(help) && !shell()?.automation;
  const [ready, setReady] = useState(false);
  const [place, setPlace] = useState<{ arrow: number; side: string }>();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const target = () => (typeof anchor === "string" ? document.querySelector(anchor) : anchor.current);
  useEffect(() => {
    if (!eligible) return;
    let timer = setTimeout(function attempt() {
      if (showing && showing !== help) return;
      // Reading or typing: try again once the person pauses.
      if (tipHelp.busy?.()) return void (timer = setTimeout(attempt, 2000));
      if (!claimSessionCard(help)) return;
      showing = help;
      setReady(true);
    }, delay);
    return () => {
      clearTimeout(timer);
      if (showing === help) showing = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, help]);
  const dismiss = () => {
    markTipSeen(help);
    if (showing === help) showing = null;
  };
  // Using the feature counts as having seen the tip.
  useEffect(() => {
    if (!ready) return;
    const el = target();
    if (!el) return;
    el.addEventListener("pointerdown", dismiss);
    return () => el.removeEventListener("pointerdown", dismiss);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  // The feature it points at, once it is on the page (a selector may match only later).
  const [element, setElement] = useState<Element | null>(null);
  useEffect(() => {
    if (!ready) return setElement(null);
    const find = () => {
      const el = target();
      const box = el?.getBoundingClientRect();
      const seen = !!el && el.isConnected && !!box && !!(box.width || box.height) && box.bottom > 0 && box.top < window.innerHeight;
      setElement(seen ? el : null);
    };
    find();
    const timer = setInterval(find, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  // Beside the feature (flipped at the window's edge), following it as anything scrolls, with
  // its arrow on the feature's middle.
  useAnchoredOverlay(!!element, ref, element, {
    placement: side === "right" ? "right" : side === "above" ? "top" : "bottom",
    gap: 10,
    onPlace: (placement, at) => {
      const card = ref.current;
      const box = element?.getBoundingClientRect();
      if (!card || !box) return;
      const main = placement.split("-")[0];
      const across = main === "left" || main === "right";
      const length = across ? card.offsetHeight : card.offsetWidth;
      const arrow = across ? box.top + box.height / 2 - at.y : box.left + box.width / 2 - at.x;
      const next = { side: TIP_SIDE[main] ?? "below", arrow: Math.round(Math.max(12, Math.min(arrow, length - 12))) };
      setPlace((now) => (now?.side === next.side && now.arrow === next.arrow ? now : next));
    },
  });
  if (!eligible || !ready || !element) return null;
  const showMe = tipHelp.lesson?.(help);
  return createPortal(
    <div
      ref={ref}
      className="kx-tip"
      role="note"
      aria-labelledby={titleId}
      data-tip={help}
      data-side={place?.side}
      style={place ? { ["--kx-tip-arrow" as string]: `${place.arrow}px` } : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          dismiss();
        }
      }}
    >
      <Icon name="tip" size={12} aria-hidden="true" />
      <div>
        <strong id={titleId}>{entry.title}</strong>
        <p>{entry.body}</p>
      </div>
      {showMe && (
        <button
          type="button"
          className="kx-tip-done"
          onClick={() => {
            dismiss();
            showMe();
          }}
        >
          Show me
        </button>
      )}
      <button type="button" className="kx-tip-done" onClick={dismiss}>
        Got it
      </button>
    </div>,
    document.body,
  );
}

/** Settings › General › Glossary: every term, in a list that opens one at a time. */
export function Glossary() {
  const terms = allHelp().filter((e): e is [string, TermEntry] => e[1].kind === "term");
  return (
    <dl className="kx-glossary">
      {terms.map(([id, t]) => (
        <div key={id} data-help={id}>
          <dt>{t.term}</dt>
          <dd>{t.text}</dd>
        </div>
      ))}
    </dl>
  );
}
