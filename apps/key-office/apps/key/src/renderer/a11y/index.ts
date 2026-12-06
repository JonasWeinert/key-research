// F10: the accessibility kit, as the app's renderer and its plugins' UI reach it. It lives in
// @key/design-system (packages/design-system/src/a11y.tsx) so the shared packages carry the same
// kit; docs/design/accessibility.md says when to use each part.
export { announce, LiveRegions, useRovingTabIndex, useListboxNav, FocusScope, useVirtualA11y, usePrefersReducedMotion, rovingNext, typeahead, virtualA11y, type Orientation } from "@key/design-system";
