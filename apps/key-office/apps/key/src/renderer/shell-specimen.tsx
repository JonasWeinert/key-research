// Whole-window specimens: the real shell (App) with its sidebar, tab strip, status bar and one
// DOM view, on the action specimens' deterministic host (createShellSpecimenHost). They cover
// the surfaces no view specimen shows, and are the pixel gate for moving shell parts into
// contribution points.
import type { ReactNode } from "react";
import App from "./App";
import type { AppSettings } from "./library-api";
// As index.tsx: first-party plugins' renderer parts register themselves.
import "./plugin-index";
import { packageShellContent } from "./action-specimen-model";
import { ActivitySpecimen } from "./activity-specimen";
import type { Invoke } from "./library-api";

const hostInvoke = () => (window as unknown as { key: { invoke: Invoke } }).key.invoke;

interface ShellSpecimen {
  section: string;
  content?: Record<string, unknown>;
  settings?: Partial<AppSettings>;
  /** The library's view counts besides the fixture's (a view with none is not shown). */
  counts?: Record<string, number>;
  render: () => ReactNode;
}
const shell = (section: string, content?: Record<string, unknown>, settings?: Partial<AppSettings>): ShellSpecimen => ({ section, content, settings, render: () => <App /> });

export const shellSpecimens = {
  // Keys match shell-specimen-cases.json.
  "shell-home": shell("home"),
  "shell-library": shell("sources"),
  "shell-search": shell("search"),
  // The Web pill on with a query: the catalogues' merged results (org.key.web's gate).
  "shell-search-web": shell("search"),
  // States and widths the audit could not see (ui-audit item 11); the runner hovers, clicks or
  // opens what each case's steps say.
  "shell-library-hover": shell("sources"),
  "shell-library-selected": shell("sources"),
  "shell-library-900": shell("sources"),
  "shell-tag-manager": shell("sources"),
  "shell-onboarding": shell("home", undefined, { onboarded: false }),
  // The Inbox with what two feeds brought and a work saved by the user (org.key.feeds' gate).
  "shell-inbox": shell("inbox"),
  // Database search on its sample data (org.key.literature's gate).
  "shell-db-search": shell("databases"),
  // Feeds & alerts over the Inbox: what is followed, by kind, and how long items are kept.
  "shell-feeds": shell("inbox"),
  // A review's overview: its tab, the sidebar's Reviews row and PRISMA (org.key.review's gate), on
  // the package's specimen fixture (plugins/org.key.review/specimen/shell.ts).
  "shell-review": shell("review", packageShellContent("review")),
  // Its title-and-abstract screening, opened from the overview (the screening keys' screen).
  "shell-review-screening": shell("review", packageShellContent("review")),
  // The Zotero sheet over the library (org.key.zotero's gate).
  "shell-zotero-sheet": shell("sources"),
  // The library's To read and Recently read views, with queued and read sources (org.key.reading's gate).
  "shell-library-reading": { ...shell("sources"), counts: { toRead: 2, recent: 1 } },
  // A linked folder open in the sidebar and its text file in a file tab (org.key.files' gate), on
  // the package's specimen fixture (plugins/org.key.files/specimen/shell.ts).
  "shell-files": shell("file", packageShellContent("file")),
  // The same file at 800 px: its actions leave the row for the More menu instead of overlapping.
  "shell-files-800": shell("file", packageShellContent("file")),
  // The activity bar in a note's tab: the library's Pages shows as Notes, and as Pages with notes off.
  "shell-activity-bar": { ...shell("note"), render: () => <ActivitySpecimen invoke={hostInvoke()} /> },
  "shell-activity-bar-notes-off": { ...shell("note"), render: () => <ActivitySpecimen invoke={hostInvoke()} notesOff /> },
} satisfies Record<string, ShellSpecimen>;
