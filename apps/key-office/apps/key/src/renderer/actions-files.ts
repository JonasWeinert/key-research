/** Item 13: typed contracts for files, terminals, media, import and citations. Each entry
 * mirrors a Rust spec in crates/key-actions; calls go through `libraryAction`. */
import type { Revision, TextWindow, Encoding } from "./files/file-controller";
import type { TerminalPoll } from "./files/terminal-controller";
import type { RunResult } from "./files/run-controller";
import type { RunPlanResult } from "./files/RunControl";
import type { TableData } from "./files/DelimitedTable";
export type { LibraryActionContract } from "./actions-library";

declare module "./actions-library" {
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
  }
}
