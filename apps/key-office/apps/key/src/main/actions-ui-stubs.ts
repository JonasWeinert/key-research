import { vi } from "vitest";
import type { UiWindowHost } from "./actions-ui";

/** Test-only: mocks for the shell verbs a UI action test does not exercise. */
export function uiVerbStubs(): Pick<UiWindowHost, "show" | "switchWorkspace" | "quickCapture" | "tabSwitcher" | "openHome" | "openRecordFile" | "takeNoteAppends" | "paneState" | "paneSaved" | "searchPreview" | "readerFocus" | "runCommand" | "addFiles" | "importPaths" | "choosePath" | "choosePaths" | "zoteroPlugin" | "fileOpenIn" | "openPath" | "revealPath" | "linkFolder" | "openUrl"> {
  return {
    show: vi.fn(), switchWorkspace: vi.fn(async () => {}), quickCapture: vi.fn(), tabSwitcher: vi.fn(async () => {}), openHome: vi.fn(),
    openRecordFile: vi.fn(async () => {}), takeNoteAppends: vi.fn(() => []), paneState: vi.fn(), paneSaved: vi.fn(async () => {}),
    searchPreview: vi.fn(async () => {}), readerFocus: vi.fn(), runCommand: vi.fn(),
    addFiles: vi.fn(async () => []), importPaths: vi.fn(async () => []), choosePath: vi.fn(async () => null), choosePaths: vi.fn(async () => []),
    zoteroPlugin: vi.fn(async () => null), fileOpenIn: vi.fn(async () => undefined), openPath: vi.fn(async () => {}), revealPath: vi.fn(),
    linkFolder: vi.fn(async () => null), openUrl: vi.fn(async () => {}),
  };
}
