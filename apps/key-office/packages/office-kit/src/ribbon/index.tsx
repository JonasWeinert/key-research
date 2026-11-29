// The ribbon framework: tab strip, groups that fold to the window's width, controls, galleries,
// menus, popovers, tooltips, keytips, the command search, the Quick Access Toolbar and the status
// bar's frame. An editor gives it its tabs as a `RibbonSpec` (`EditorRegistry.ribbon`).
import "./ribbon.css";
export { Ribbon, ribbonSpec } from "./Ribbon";
export { CommandSearch, type CommandSearchHandle } from "./CommandSearch";
export { MenuPopover } from "./Menu";
export { Popover } from "./popover";
export { TooltipLayer, hideTip, tipProps, type Tip } from "./tooltip";
export { ColorButton, CommandButton, ControlView, FontBox, MenuButton, SizeBox, SplitButton } from "./controls";
export { StatusBarFrame, StatusItem, ZoomSlider, registerStatusItem, sliderToZoom, zoomToSlider, type StatusBarItemSpec, type StatusCell, type StatusChoice } from "./status";
export { registerGallery, RibbonGallery, SHAPE_PATHS, shapeFace, type GalleryConfig, type GalleryTile } from "./galleries";
export { findCommand, parseLocation, searchEntries, type ControlHit, type SearchEntry } from "./search";
export { ask, formatShortcut, isMac, labelOf, remember, remembered, runCommand } from "./util";
export * from "./model";
