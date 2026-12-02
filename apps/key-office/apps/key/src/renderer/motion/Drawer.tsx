// Adapted from https://beui.dev/components/motion/drawer (MIT; BEUI-LICENSE.txt).
// Key adds a chrome inset, focus containment, and native overlay lifecycle callbacks.
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { useStableModalSize } from "../modal-size";
const SPRING_PANEL = {
  type: "spring",
  stiffness: 420,
  damping: 40,
  mass: 0.5,
} as const;
const EASE_OUT = [0.16, 1, 0.3, 1] as const;
function Panel({
  children,
  presentation,
  label,
}: {
  children: ReactNode;
  presentation: "drawer" | "dialog" | "sheet" | "window";
  label: string;
}) {
  const present = useIsPresent(),
    reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const modal = presentation !== "drawer";
  useStableModalSize(ref, modal);
  useEffect(() => {
    // Content that already took focus on mount (a picker's search field) keeps it: this runs
    // after its children's effects and would otherwise move focus to the sheet's Close button.
    if (present && !ref.current?.contains(document.activeElement))
      // A field that asks for it first (a search field is a text area), else the first control.
      (ref.current?.querySelector<HTMLElement>("[data-autofocus]") ??
        ref.current?.querySelector<HTMLElement>("button:not(:disabled),input:not(:disabled)"))
        ?.focus();
  }, [present]);
  return (
    <motion.aside
      ref={ref}
      data-presentation={modal ? presentation : undefined}
      className={`key-global-drawer key-ui-root ${modal ? "key-modal " : ""}${presentation === "dialog" ? "key-global-dialog" : presentation === "sheet" ? "key-global-sheet" : presentation === "window" ? "key-global-sheet key-global-window" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      inert={!present}
      initial={
        presentation === "sheet" || presentation === "window"
          ? { opacity: 0, y: reduce ? 0 : -14, scale: reduce ? 1 : 0.985 }
          : presentation === "dialog"
          ? { opacity: 0, y: reduce ? 0 : 12 }
          : reduce
            ? { opacity: 0 }
            : { x: "-100%" }
      }
      animate={
        presentation === "sheet" || presentation === "window"
          ? { opacity: 1, y: 0, scale: 1 }
          : presentation === "dialog"
          ? { opacity: 1, y: 0 }
          : reduce
            ? { opacity: 1 }
            : { x: 0 }
      }
      exit={
        presentation === "sheet" || presentation === "window"
          ? { opacity: 0, y: reduce ? 0 : -10, scale: reduce ? 1 : 0.985 }
          : presentation === "dialog"
          ? { opacity: 0, y: reduce ? 0 : 8 }
          : reduce
            ? { opacity: 0 }
            : { x: "-100%" }
      }
      transition={reduce ? { duration: 0.2, ease: EASE_OUT } : SPRING_PANEL}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const controls = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
          ) || [],
        ).filter((el) => el.getClientRects().length && !el.closest("[inert]"));
        const first = controls[0],
          last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
    >
      {children}
    </motion.aside>
  );
}
export function Drawer({
  open,
  onClose,
  onExitComplete,
  children,
  presentation = "drawer",
  label = "Property details",
}: {
  presentation?: "drawer" | "dialog" | "sheet" | "window";
  label?: string;
  open: boolean;
  onClose: () => void;
  onExitComplete: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = before;
      window.removeEventListener("keydown", key);
    };
  }, [open, onClose]);
  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <motion.button
          key="scrim"
          className="key-global-drawer-scrim"
          aria-label="Close property drawer"
          tabIndex={-1}
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: EASE_OUT }}
        />
      )}
      {open && (
        <Panel key="panel" presentation={presentation} label={label}>
          {children}
        </Panel>
      )}
    </AnimatePresence>
  );
}
