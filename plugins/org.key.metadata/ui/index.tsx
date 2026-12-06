// org.key.metadata in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The library, its selection panel, source and entity
// pages, the field review sheet and the references list reach lookups through the seam
// `org.key.metadata.lookups`: Look up, Update metadata…, Check for retractions, fresh metrics and
// citations by year, the retraction notices in the status bar and their Dismiss, and what
// OpenAlex knows of a cited work. Switched off, all of it goes at once while what was found keeps
// showing; switched on, it comes back.
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { metadataAction } from "./actions";
import "./split-menu";
import type { MetadataLookups } from "./api";

const OWNER = "org.key.metadata";

provideSeam<MetadataLookups>(OWNER, "org.key.metadata.lookups", { action: metadataAction });
