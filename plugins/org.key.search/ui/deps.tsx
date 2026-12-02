// What org.key.search draws and calls of other areas, reached through their seams (never their
// files): the library's fields and filter builder (a search field's suggestions), an item as
// Quick Look shows it (the picker's detail pane), the source move (adding a found work) and Find
// PDF. Each part draws nothing (or does nothing) while its provider is turned off.
import { useEffect, useState, type ComponentProps } from "react";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { LibraryFilters, LibraryPage } from "../../../apps/key-office/apps/key/src/renderer/plugins/library";
import type { FilterField } from "../../../apps/key-office/apps/key/src/renderer/filter-fields";
import type { SourceMover } from "../../../apps/key-office/apps/key/src/renderer/source-move";
import type { PdfFinder } from "../../../apps/key-office/apps/key/src/renderer/find-pdf";

export type { FilterField } from "../../../apps/key-office/apps/key/src/renderer/filter-fields";
export type { DetectedKind, Detection } from "../../../apps/key-office/apps/key/src/renderer/smart-query";
export type { DetailItem } from "../../../apps/key-office/apps/key/src/renderer/item-detail";

const FILTERS = "org.key.library.filters";
const PAGE = "org.key.library.page";
const SOURCE_MOVE = "org.key.library.sourceMove";
const PDF_FIND = "org.key.pdf.find";

const off = (area: string): never => {
  throw Error(`${area} is turned off in Settings › Plugins`);
};
const need = <T extends object>(id: string, area: string) => seam<T>(id) ?? off(area);

// The library's fields and filters.
const NO_FIELDS: FilterField[] = [];
/** The workspace's fields (cached briefly by the library); none while the library is off. */
export function useFilterFields(invoke: Invoke | undefined, workspaceId: string | undefined): FilterField[] {
  const filters = useSeam<LibraryFilters>(FILTERS);
  const [fields, setFields] = useState<FilterField[]>(NO_FIELDS);
  const [version, setVersion] = useState(0);
  useEffect(() => filters?.watchFilterFields(() => setVersion((v) => v + 1)), [filters]);
  useEffect(() => {
    if (!invoke || !workspaceId || !filters) return setFields(NO_FIELDS);
    let live = true;
    void filters.filterFields(invoke, workspaceId).then((f) => live && setFields(f));
    return () => {
      live = false;
    };
  }, [filters, invoke, workspaceId, version]);
  return fields;
}
export const parseQuery: LibraryFilters["parseQuery"] = (...args) => seam<LibraryFilters>(FILTERS)?.parseQuery(...args) ?? Promise.resolve([]);
export const fieldsStarting: LibraryFilters["fieldsStarting"] = (...args) => seam<LibraryFilters>(FILTERS)?.fieldsStarting(...args) ?? [];
export const fieldNamed: LibraryFilters["fieldNamed"] = (...args) => seam<LibraryFilters>(FILTERS)?.fieldNamed(...args);
export function FilterBuilder(props: ComponentProps<LibraryFilters["FilterBuilder"]>) {
  const filters = useSeam<LibraryFilters>(FILTERS);
  return filters ? <filters.FilterBuilder {...props} /> : null;
}
export function FilterBuilderButton(props: ComponentProps<LibraryFilters["FilterBuilderButton"]>) {
  const filters = useSeam<LibraryFilters>(FILTERS);
  return filters ? <filters.FilterBuilderButton {...props} /> : null;
}

// An item as Quick Look shows it.
export function ItemDetail(props: ComponentProps<LibraryPage["ItemDetail"]>) {
  const page = useSeam<LibraryPage>(PAGE);
  return page ? <page.ItemDetail {...props} /> : null;
}

// The source move: a found work into the library, and how a web result looks as a source.
export const addWorkToLibrary: SourceMover["addWorkToLibrary"] = (...args) => need<SourceMover>(SOURCE_MOVE, "The library").addWorkToLibrary(...args);
export const webLookEntry: SourceMover["webLookEntry"] = (...args) => need<SourceMover>(SOURCE_MOVE, "The library").webLookEntry(...args);

// PDF: Find PDF for a source just added.
export const findPdfAfterAdd: PdfFinder["findPdfAfterAdd"] = async (...args) => seam<PdfFinder>(PDF_FIND)?.findPdfAfterAdd(...args);
