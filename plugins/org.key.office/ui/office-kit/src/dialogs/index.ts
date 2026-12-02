// Building blocks for editor dialogs (Dialogs A and B).
//
// A dialog is a component registered with `registerDialog(id, Component)`; it renders a `Sheet` and
// calls `close()` when done. Props it receives come from `ui.dialog {name, …}` or the engine's
// `{open: name, …}` request. A dialog opened by another dialog (Modify Style → Format → Font) gets an
// `onResult` prop: it hands back its values instead of running commands.
export { Sheet, Tabs, Section, Row, Field, Grid, Columns, Note, Button, type SheetProps } from "./Sheet";
export { TextInput, TextArea, Password, NumberInput, MeasureInput, Select, Combo, Check, Radios, Segmented, ListBox, type Option } from "./fields";
export { ColorInput, fromEngineColor, bareHex, normalizeHex, isDark, tint, setThemeColors, STANDARD_COLORS, DEFAULT_THEME, type ColorValue } from "./color";
export { Preview, GreyText, PageThumb } from "./Preview";
export { query, runAll, runSteps, useLoad, useQuery, errorText, changed, str, num, bool, obj, arr, type Loaded } from "./engine";
export { showPrompt, alert, confirm, choose, input, password } from "./prompt";
export * from "./units";
export { openChild, type ChildProps } from "./child";
