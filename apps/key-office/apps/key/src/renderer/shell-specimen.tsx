// Whole-window specimens: the real shell (App) with its sidebar, tab strip, status bar and one
// DOM view, on the action specimens' deterministic host (createShellSpecimenHost). They cover
// the surfaces no view specimen shows, and are the pixel gate for moving shell parts into
// contribution points.
import type { ReactNode } from "react";
import App from "./App";
// As index.tsx: first-party plugins' renderer parts register themselves.
import.meta.glob("./plugins/*.tsx", { eager: true });

interface ShellSpecimen {
  section: string;
  content?: Record<string, unknown>;
  render: () => ReactNode;
}
const shell = (section: string, content?: Record<string, unknown>): ShellSpecimen => ({ section, content, render: () => <App /> });

export const shellSpecimens = {
  // Keys match shell-specimen-cases.json.
  "shell-home": shell("home"),
  "shell-library": shell("sources"),
  "shell-search": shell("search"),
  // The Inbox with what two feeds brought and a work saved by the user (org.key.feeds' gate).
  "shell-inbox": shell("inbox"),
} satisfies Record<string, ShellSpecimen>;
