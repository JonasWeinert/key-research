// The reading list's typed actions (manifest.json `contributes.actions`), as the renderer calls
// them: the kernel decides each one (refused while the plugin is off) and routes it to the
// workspace host, where the plugin's crate answers. No raw host call for reading is made.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { Operation } from "../../org.key.library/ui/library-hygiene";
import type { Reading, ReadingStatus } from "./reading-ui";
import type { ListPreset, ReadingListSummary, ReadingListView } from "./lists-model";

export interface ReadingActionContract {
  "library.reading.get": [{ id: string }, Reading];
  "library.reading.event": [{ id: string; kind?: string | null; page?: number | null; pageCount?: number | null }, Reading];
  "library.reading.set": [{ ids: string[]; status?: ReadingStatus | null }, Operation];
  "reading.list.list": [object, { lists: ReadingListSummary[] }];
  "reading.list.get": [{ id: string }, ReadingListView];
  "reading.list.create": [{ name: string; items?: string[] }, ReadingListView];
  "reading.list.rename": [{ id: string; name: string }, ReadingListView];
  "reading.list.add": [{ id: string; items: string[] }, { added: number; list: ReadingListView }];
  "reading.list.remove": [{ id: string; items: string[] }, { removed: number; list: ReadingListView }];
  "reading.list.reorder": [{ id: string; items?: string[]; preset?: ListPreset; descending?: boolean | null }, ReadingListView];
  "reading.list.delete": [{ id: string }, { deleted: boolean }];
}

export function readingAction<K extends keyof ReadingActionContract>(name: K, params: { workspaceId: string } & ReadingActionContract[K][0]): Promise<ReadingActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>);
}
