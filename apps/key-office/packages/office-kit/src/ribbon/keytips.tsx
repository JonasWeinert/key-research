// Keytips: a lone ⌥/Alt press (or F10) shows letter badges on the tabs and the Quick Access
// Toolbar; typing a tab's letters shows the badges of its controls; typing a control's letters
// presses it (a menu opens and takes the arrow keys). Escape steps back, a click anywhere ends it.
// Badges are read from the DOM (`data-tab-keytip`, `data-qat-keytip`, `data-kt` labels with an
// optional fixed `data-keytip`), so every control that is drawn gets one.
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { keytipFrom } from "./util";

type Mode = { level: "off" } | { level: "tabs" } | { level: "controls" };

interface Badge {
  key: string;
  el: HTMLElement;
  rect: DOMRect;
}

function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && !el.closest("[hidden]") && !(el as HTMLButtonElement).disabled;
}

function collect(root: HTMLElement, level: "tabs" | "controls", extra: HTMLElement[] = []): Badge[] {
  if (level === "tabs") {
    const els = [root, ...extra].flatMap((r) => [...r.querySelectorAll<HTMLElement>("[data-tab-keytip], [data-qat-keytip]")]).filter(visible);
    return els.map((el) => ({ key: (el.dataset.tabKeytip ?? el.dataset.qatKeytip)!, el, rect: el.getBoundingClientRect() }));
  }
  // The shown mode's controls: the full ribbon's groups or the compact strip.
  const body = root.querySelector<HTMLElement>("[data-keytip-scope]") ?? root.querySelector<HTMLElement>(".kr-ribbon-body");
  if (!body) return [];
  const els = [...body.querySelectorAll<HTMLElement>("[data-kt]")].filter(visible);
  const taken = new Set<string>();
  const fixed = new Map<HTMLElement, string>();
  for (const el of els) {
    const k = el.dataset.keytip?.toUpperCase();
    if (k && !taken.has(k)) {
      taken.add(k);
      fixed.set(el, k);
    }
  }
  const out: Badge[] = [];
  for (const el of els) {
    let k = fixed.get(el);
    if (!k) {
      k = keytipFrom(el.dataset.kt ?? "", taken);
      if (!k) continue;
      taken.add(k);
    }
    out.push({ key: k, el, rect: el.getBoundingClientRect() });
  }
  return out;
}

function press(el: HTMLElement) {
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return;
  }
  const input = el.querySelector("input");
  if (input && el.tagName === "LABEL") {
    (input as HTMLInputElement).click();
    return;
  }
  el.click();
}

export interface KeytipOptions {
  /** More places with first-level badges (the compact strip's section menu, a portal). */
  extraRoots?: () => HTMLElement[];
  /** Called as the level changes, before the badges are read (the compact strip opens its
   *  section menu for the first level). */
  onLevel?: (level: Mode["level"]) => void;
  /** Whether what `onLevel` opened has drawn (badges are read once it holds, or after ~10 frames). */
  ready?: (level: Mode["level"]) => boolean;
}

/** Keytips over the ribbon at `root`; `onTab` selects a tab (by its element's click). */
export function useKeytips(root: RefObject<HTMLElement | null>, enabled: boolean, options: KeytipOptions = {}) {
  const opts = useRef(options);
  opts.current = options;
  const [mode, setMode] = useState<Mode>({ level: "off" });
  const [typed, setTyped] = useState("");
  const [badges, setBadges] = useState<Badge[]>([]);
  const lone = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const onDown = (e: KeyboardEvent) => {
      if (mode.level === "off") {
        lone.current = (e.key === "Alt" || e.key === "AltGraph") && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.repeat;
        if (e.key === "F10" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          setMode({ level: "tabs" });
        }
        return;
      }
      // Keytips are up: every key is theirs.
      if (e.key === "Alt" || e.key === "Shift" || e.key === "Meta" || e.key === "Control") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setTyped("");
        setMode(mode.level === "controls" ? { level: "tabs" } : { level: "off" });
        return;
      }
      if (e.key === "Backspace") {
        setTyped((t) => t.slice(0, -1));
        return;
      }
      const ch = (e.code.startsWith("Key") ? e.code.slice(3) : e.code.startsWith("Digit") ? e.code.slice(5) : e.key).toUpperCase();
      if (ch.length !== 1) return;
      const next = typed + ch;
      const exact = badges.find((b) => b.key === next);
      const longer = badges.some((b) => b.key.startsWith(next) && b.key !== next);
      if (exact && !longer) {
        setTyped("");
        if (mode.level === "tabs" && exact.el.dataset.tabKeytip) {
          exact.el.click();
          setMode({ level: "controls" });
        } else {
          setMode({ level: "off" });
          press(exact.el);
        }
      } else if (longer) setTyped(next);
      else setTyped("");
    };
    const onUp = (e: KeyboardEvent) => {
      if ((e.key === "Alt" || e.key === "AltGraph") && lone.current && mode.level === "off") {
        lone.current = false;
        setMode({ level: "tabs" });
      } else if (mode.level !== "off" && (e.key === "Alt" || e.key === "AltGraph")) {
        // A second lone Alt press hides them again.
        if (lone.current) setMode({ level: "off" });
      }
    };
    const anyKey = (e: KeyboardEvent) => {
      if (e.key !== "Alt" && e.key !== "AltGraph") lone.current = false;
    };
    const off = () => mode.level !== "off" && setMode({ level: "off" });
    window.addEventListener("keydown", anyKey, true);
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("blur", off);
    window.addEventListener("resize", off);
    return () => {
      window.removeEventListener("keydown", anyKey, true);
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("pointerdown", off, true);
      window.removeEventListener("blur", off);
      window.removeEventListener("resize", off);
    };
  }, [enabled, mode, typed, badges]);

  useEffect(() => {
    opts.current.onLevel?.(mode.level);
    if (mode.level === "off" || !root.current) {
      setBadges([]);
      return;
    }
    // Wait for a tab or section just selected (or the section menu) to draw.
    let frames = 0;
    let raf = 0;
    const read = () => {
      frames++;
      if (frames < 2 || (frames < 12 && opts.current.ready && !opts.current.ready(mode.level))) {
        raf = requestAnimationFrame(read);
        return;
      }
      if (root.current) setBadges(collect(root.current, mode.level as "tabs" | "controls", opts.current.extraRoots?.() ?? []));
    };
    raf = requestAnimationFrame(read);
    return () => cancelAnimationFrame(raf);
  }, [mode, root]);

  return { active: mode.level !== "off", show: () => setMode({ level: "tabs" }), layer: <KeytipLayer badges={badges} typed={typed} /> };
}

function KeytipLayer({ badges, typed }: { badges: Badge[]; typed: string }) {
  if (!badges.length) return null;
  return createPortal(
    <div className="kr-keytips" aria-hidden>
      {badges
        .filter((b) => b.key.startsWith(typed))
        .map((b, i) => (
          <span
            key={i}
            className="kr-keytip"
            // Menu rows (the compact strip's sections) carry theirs at the end, centred.
            style={b.el.dataset.keytipEnd !== undefined ? { left: b.rect.right - 20, top: b.rect.top + b.rect.height / 2 - 8 } : { left: b.rect.left + b.rect.width / 2, top: b.el.dataset.tabKeytip || b.el.dataset.qatKeytip ? b.rect.bottom - 4 : b.rect.bottom - 8 }}
          >
            <b>{typed}</b>
            {b.key.slice(typed.length)}
          </span>
        ))}
    </div>,
    document.body,
  );
}
