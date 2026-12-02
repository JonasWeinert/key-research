// org.key.library's renderer seams that the shell draws (docs/architecture/plugin-packages.md
// §32). Their providers are in index.tsx; consumers take them with `useSeam` or `seam` and draw
// nothing of them while the library is off. Import these types with `import type`.
import type { ComponentType, LazyExoticComponent } from "react";
import type { EntityPopover } from "./entity-ui";
import type RelationMap from "./RelationMap";
import type { ItemDetail, WorkDetail, previewPath } from "./item-detail";
import type { webLookEntry } from "./source-move-look";
import type { CreatorLink, TagLink, VenueLink } from "./entity-ui";
import type { FilterLink, FilterLinks, showInLibrary, sourceFilter } from "./filter-links";
import type ReferenceLibrary from "./ReferenceLibrary";
import type SourcePage from "./SourcePage";
import type { MediaOff } from "./SourcePage";
import type { AddSheet } from "./AddSheet";

/** `org.key.library.entities`: people, venues, topics and tags as links and choices, and the
 *  relation map, for the shell's item previews, links and note embeds. */
export interface LibraryEntities {
  EntityPopover: typeof EntityPopover;
  RelationMap: LazyExoticComponent<typeof RelationMap>;
  CreatorLink: typeof CreatorLink;
  TagLink: typeof TagLink;
  VenueLink: typeof VenueLink;
  FilterLink: typeof FilterLink;
  FilterLinks: typeof FilterLinks;
  showInLibrary: typeof showInLibrary;
  sourceFilter: typeof sourceFilter;
}

/** `org.key.library.look`: how Quick Look shows a source or a work (its detail pane and the file
 *  it previews), and the look entry of a work found elsewhere. */
export interface LibraryLook {
  ItemDetail: typeof ItemDetail;
  WorkDetail: typeof WorkDetail;
  previewPath: typeof previewPath;
  webLookEntry: typeof webLookEntry;
}

/** `org.key.library.surfaces`: the library's own surfaces as components (the library list, a
 *  source's page, its stand-in for a video while Media is off, the Add sheet), for the action
 *  specimens that draw them outside a window. */
export interface LibrarySurfaces {
  ReferenceLibrary: typeof ReferenceLibrary;
  SourcePage: typeof SourcePage;
  MediaOff: typeof MediaOff;
  AddSheet: typeof AddSheet;
}

/** Anything drawn in a slot the shell offers (a settings section, a sheet). */
export type Slot<P = object> = ComponentType<P>;
