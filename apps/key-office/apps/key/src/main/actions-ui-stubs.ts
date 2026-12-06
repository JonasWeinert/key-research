import { vi } from "vitest";
import type { UiWindowHost } from "./actions-ui";

/** Test-only: mocks for the shell verbs a UI action test does not exercise. */
export function uiVerbStubs(): Pick<UiWindowHost, "show" | "switchWorkspace" | "quickCapture" | "tabSwitcher" | "openHome" | "openRecordFile" | "takeNoteAppends" | "paneState" | "paneSaved" | "openSearch" | "searchPreview" | "readerFocus" | "runCommand" | "verb" | "openDialog" | "saveDialog" | "openPath" | "revealPath" | "openWith" | "zoteroPlugin" | "osService"> {
  return {
    show: vi.fn(), switchWorkspace: vi.fn(async () => {}), quickCapture: vi.fn(), tabSwitcher: vi.fn(async () => {}), openHome: vi.fn(),
    openRecordFile: vi.fn(async () => {}), takeNoteAppends: vi.fn(() => []), paneState: vi.fn(), paneSaved: vi.fn(async () => {}),
    openSearch: vi.fn(), searchPreview: vi.fn(async () => {}), readerFocus: vi.fn(), runCommand: vi.fn(),
    verb: vi.fn(async () => undefined), openDialog: vi.fn(async () => []), saveDialog: vi.fn(async () => null), openPath: vi.fn(async () => {}),
    revealPath: vi.fn(), openWith: vi.fn(async () => undefined), zoteroPlugin: vi.fn(async () => null), osService: vi.fn(async () => ({})),
  };
}
