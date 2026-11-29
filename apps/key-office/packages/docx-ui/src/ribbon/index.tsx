// The ribbon and all command chrome: tabs, groups, controls, galleries, Quick Access Toolbar,
// keytips, command search, mini toolbar, context menus and the status bar. Keep these export names.
import "./ribbon.css";
export { Ribbon, DEFAULT_QAT } from "./Ribbon";
export { StatusBar } from "./StatusBar";
/** Mini toolbar and context menus, drawn above the document. */
export { RibbonOverlays } from "./Overlays";
export { TABS, CONTEXTUAL, findCommand, parseLocation, searchEntries } from "./tabs";
export type { TabDef, GroupDef, Control, MenuItem, MenuSpec } from "./model";
