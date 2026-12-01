// org.key.reading in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The reading list's pieces the library draws through
// the seam `org.key.reading.status`: the status control (rows, a source's bar, a selection), a
// source's reading summary, and the library's To read and Recently read views. Switched off, all
// of it goes at once (the library shows a source's status as plain text) and comes back when it
// is switched on.
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReadingUi } from "./api";
import { ReadingStatusControl, SourceStatus, SourceSummary } from "./reading-ui";

const OWNER = "org.key.reading";

provideSeam<ReadingUi>(OWNER, "org.key.reading.status", {
  StatusControl: ReadingStatusControl,
  SourceStatus,
  SourceSummary,
  views: [
    ["toread", "To read"],
    ["recent", "Recently read"],
  ],
});
