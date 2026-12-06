// @key/plugin-ui: write a Key plugin's UI in React against Key's component kit. It runs in a
// sandboxed worker; Key draws the result natively (docs/architecture/plugins.md §3.3, §4.1).
export * from "./components";
export { definePlugin, runPlugin, useKey, useCommitValue, hook, KeyError, type KeyApi, type KeyData, type ItemRef, type Stored, type Page, type NetResponse, type PluginDefinition } from "./runtime";
export type { PluginEvent, HookAnswer } from "./protocol";
export { KIT_VERSION, type Node, type Json } from "./kit";
// F10: the accessibility kit's pure parts (which item a key moves to, type-ahead, a virtual row's
// ARIA position). Focus and announcements are Key's: it draws a plugin's kit nodes.
export { rovingNext, typeahead, virtualA11y, type Orientation } from "../../design-system/src/a11y-core";
