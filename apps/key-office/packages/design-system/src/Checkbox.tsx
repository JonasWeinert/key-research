// Adapted from beUI Checkbox (MIT; BEUI-LICENSE.txt).
import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
  tabIndex,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
  tabIndex?: number;
}) {
  const reduce = useReducedMotion(),
    show = checked || indeterminate;
  return (
    <motion.button
      type="button"
      role="checkbox"
      disabled={disabled}
      tabIndex={tabIndex}
      className="key-motion-checkbox"
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      data-state={show ? "checked" : "unchecked"}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      whileTap={reduce ? undefined : { scale: 0.92 }}
      transition={{ type: "spring", stiffness: 500, damping: 30, mass: 0.6 }}
    >
      <AnimatePresence initial={false}>
        {show && (
          <motion.svg
            key={indeterminate ? "mixed" : "checked"}
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduce ? false : { opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            aria-hidden="true"
          >
            <motion.path
              d={indeterminate ? "M6 12h12" : "M5 13l4 4L19 7"}
              initial={reduce ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: reduce ? 0 : 0.3 }}
            />
          </motion.svg>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/** The same checkbox for long lists (table cells): plain markup until the pointer
 *  reaches it, then the animated one (keyboard focus keeps the plain one, so focus stays). A row scrolled into view costs no animation setup. */
export function ListCheckbox(props: Parameters<typeof Checkbox>[0]) {
  const [live, setLive] = React.useState(false);
  if (live) return <Checkbox {...props} />;
  const { checked, indeterminate = false, onChange, label, disabled = false, tabIndex } = props;
  const show = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      disabled={disabled}
      tabIndex={tabIndex}
      className="key-motion-checkbox"
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      data-state={show ? "checked" : "unchecked"}
      onPointerEnter={() => setLive(true)}
      onClick={(e) => {
        e.stopPropagation();
        setLive(true);
        onChange(!checked);
      }}
    >
      {show && (
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5 * Math.min(1.22, Math.max(0.8, Math.sqrt(16 / 12)))} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d={indeterminate ? "M3.5 8H12.5" : "M3 8.5L6.5 12L13 4.5"} />
        </svg>
      )}
    </button>
  );
}
