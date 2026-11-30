// The Vim mode in the window's status bar, while a Vim surface (a note, a document, a deck) has
// the keyboard and the Vim setting is on; nothing otherwise. Its key hint (Command held) is the
// way out of the mode: `i` from normal mode, Escape from the others. A click opens Keyboard
// settings, where the Vim keys are remapped.
import { useSyncExternalStore } from "react";
import { openKeySettings } from "../settings-catalog";
import { subscribeVimStatus, vimStatus } from "./controller";
import type { VimMode } from "./core";
import "./vim.css";

const LABELS: Record<VimMode, string> = { normal: "Normal", insert: "Insert", visual: "Visual", visualLine: "Visual Line" };

export function VimModeIndicator() {
  const status = useSyncExternalStore(subscribeVimStatus, vimStatus, vimStatus);
  if (!status) return null;
  return (
    <button
      type="button"
      className="kx-status-item kx-vim-mode"
      data-status-item="vim-mode"
      data-vim-mode={status.mode}
      data-command-id={status.mode === "normal" ? "vim.insert" : "vim.normalMode"}
      title="Vim mode. Click to remap the Vim keys in Keyboard settings."
      aria-label={`Vim ${LABELS[status.mode]} mode`}
      // The editor keeps the keyboard (and so its mode) through the click.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openKeySettings("keyboard")}
    >
      <span className="kx-vim-mode-light" aria-hidden="true" />
      <span className="kx-status-label">{LABELS[status.mode]}</span>
      {status.pending && <kbd className="kx-vim-pending">{status.pending}</kbd>}
    </button>
  );
}
