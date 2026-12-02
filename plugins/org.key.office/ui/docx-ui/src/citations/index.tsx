// Key-style referencing in the DOCX editor: the office kit's citations (`@key/office-kit/citations`:
// `@` trigger, finder bridge, bubble, hover cards, Citations pane, bibliography, refresh) on the
// document's `cite.*` host commands (`DocxCitationTarget`), with the Citations group on References.
import { registerCitations } from "@key/office-kit/citations";
import { docxRegistry } from "../state/editor";
import { DocxCitationTarget } from "./docx-target";

export * from "@key/office-kit/citations";
export { DocxCitationTarget } from "./docx-target";

docxRegistry.citationTarget = (editor) => new DocxCitationTarget(editor);
registerCitations(docxRegistry, { tab: "References", after: "Footnotes" });
