// The ribbon and all command chrome: tabs, groups, controls, galleries, Quick Access Toolbar,
// keytips, command search, mini toolbar, context menus and the status bar. Keep these export names.
// The framework is @key/office-kit's (`ribbon/`); Word's tabs and chrome are here.
import "@key/office-kit/ribbon";
export { Ribbon } from "@key/office-kit/ribbon";
export { DEFAULT_QAT, docxRibbon } from "./spec";
export { StatusBar } from "./StatusBar";
/** Mini toolbar and context menus, drawn above the document. */
export { RibbonOverlays } from "./Overlays";
export { TABS, CONTEXTUAL, findCommand, parseLocation, searchEntries } from "./tabs";
export type { TabDef, GroupDef, Control, MenuItem, MenuSpec } from "@key/office-kit/ribbon/model";
