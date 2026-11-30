/** Supplemental tab-strip capture uses the same adapter and control as App. */
import { groupTabsApi, shellLayoutApi, type ShellLayoutBridge } from "./actions-shell-layout";
import { GroupTabStrip } from "./tab-strip";
import { Icon } from "./icons";

export function ShellTabControlsSpecimen({ bridge }: { bridge: ShellLayoutBridge }) {
  const layout = shellLayoutApi(bridge, 7);
  return <section aria-label="Shell tab controls" style={{ width: 1100, position: "relative" }}>
    <GroupTabStrip api={groupTabsApi(bridge, 7, "control-group")} groupId="control-group" first focused lone={false}
      onFocusGroup={() => { void layout.focusGroup("control-group"); }}
      tabs={[
        { id: "pinned", title: "Library", kind: "library", active: false, pinned: true, closable: false },
        { id: "note", title: "Research questions", kind: "note", active: true, closable: true },
        { id: "pdf", title: "Memory, sleep and learning", kind: "pdf", active: false, closable: true },
      ]}
      trailingControls={<div className="key-chrome-layout-controls"><button title="Split right (⌘\)" aria-label="Split right" onClick={() => { void layout.splitRight("note"); }}><Icon name="split" /></button></div>}
    />
  </section>;
}
