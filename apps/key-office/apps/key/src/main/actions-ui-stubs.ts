import { vi } from "vitest";
import type { UiWindowHost } from "./actions-ui";

/** Test-only: mocks for the shell verbs a UI action test does not exercise. */
export function uiVerbStubs(): Pick<UiWindowHost, "show" | "switchWorkspace" | "quickCapture" | "tabSwitcher" | "openHome" | "openRecordFile" | "takeNoteAppends" | "paneState" | "paneSaved" | "searchPreview" | "readerFocus" | "runCommand"> {
  return {
    show: vi.fn(), switchWorkspace: vi.fn(async () => {}), quickCapture: vi.fn(), tabSwitcher: vi.fn(async () => {}), openHome: vi.fn(),
    openRecordFile: vi.fn(async () => {}), takeNoteAppends: vi.fn(() => []), paneState: vi.fn(), paneSaved: vi.fn(async () => {}),
    searchPreview: vi.fn(async () => {}), readerFocus: vi.fn(), runCommand: vi.fn(),
  };
}
