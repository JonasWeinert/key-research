// Files' typed actions (manifest.json `contributes.actions`), as the renderer calls them through
// `libraryAction`: the kernel decides each one (refused while Files and terminal is off) and
// routes it to the workspace host. No raw `file_*` or `store_linked_*` call is made from the
// renderer. Only this package calls them; other plugins reach linked files through its seam
// (`org.key.files.items`, api.ts).
import type { Revision, TextWindow, Encoding } from "./file-controller";
import type { TerminalPoll } from "./terminal-controller";
import type { RunResult } from "./run-controller";
import type { RunPlanResult } from "./RunControl";
import type { TableData } from "./DelimitedTable";
import type { LinkedEntries, LinkedFile, LinkedFolder } from "./linked-files";

declare module "../../../apps/key-office/apps/key/src/renderer/actions-library" {
  interface LibraryActionContract {
    "library.file.text.read": [{ id: string; offset?: number | null; limit?: number | null; expected?: Revision | null }, TextWindow];
    "library.file.text.save": [{ id: string; text: string; encoding: Encoding; expected: Revision }, Revision];
    "library.file.table.read": [{ id: string; delimiter: "csv" | "tsv" }, TableData];
    "library.file.run.plan": [{ id: string; refresh?: boolean | null; environmentId?: string | null }, RunPlanResult];
    "library.file.run": [{ id: string; environmentId?: string | null }, RunResult];
    "library.file.environments": [{ folderId: string; dir?: string | null; refresh?: boolean | null }, { environments: { id: string; title: string }[]; refreshing: boolean }];
    "library.terminal.open": [{ folderId: string; dir?: string | null; cols?: number | null; rows?: number | null }, { session: number }];
    "library.terminal.input": [{ session: number; text: string }, null];
    "library.terminal.resize": [{ session: number; cols: number; rows: number }, null];
    "library.terminal.poll": [{ session: number }, TerminalPoll];
    "library.terminal.close": [{ session: number }, null];
    "library.folder.list": [Record<string, never>, LinkedFolder[]];
    "library.folder.link": [{ path: string }, LinkedFolder];
    "library.folder.set": [{ id: string; tracked?: boolean | null; indexed?: boolean | null }, LinkedFolder];
    "library.folder.unlink": [{ id: string }, unknown];
    "library.folder.sync": [{ id: string; paths?: string[] | null }, Record<string, unknown>];
    "library.folder.entries": [{ folderId: string; dir?: string | null }, LinkedEntries];
    "library.file.get": [{ id: string }, LinkedFile | null];
    "library.file.at": [{ folderId: string; path: string }, LinkedFile];
    "library.file.read": [{ id: string }, { file: LinkedFile; text: string }];
    "library.file.write": [{ id: string; text: string; expectedMtime?: number | null }, LinkedFile];
    "library.file.create": [{ folderId: string; name: string; text: string }, LinkedFile];
    "library.file.prioritize": [{ id: string }, boolean];
    "library.file.openPdf": [{ id: string }, { id: string }];
  }
}
export {};
