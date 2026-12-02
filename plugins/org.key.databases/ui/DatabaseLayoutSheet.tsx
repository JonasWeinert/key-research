import { Button, Input, Select } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { boardDefaultProperties } from "./database-board-model";

type Layout = "table" | "list" | "gallery" | "board" | "calendar" | "timeline";

/** Edit only supported layouts; retain the rest of the saved view and other layout options. */
export function DatabaseLayoutSheet({ view, columns, titleColumn, onSave, onClose }: {
  view: Record<string, unknown>; columns: DatabaseColumn[]; titleColumn: string;
  onSave: (view: Record<string, unknown>) => Promise<void>; onClose: () => void;
}) {
  const initial = view.layout === "list" || view.layout === "gallery" || view.layout === "board" || view.layout === "calendar" || view.layout === "timeline" ? view.layout : "table";
  const [layout, setLayout] = useState<Layout>(initial);
  const [options, setOptions] = useState<Record<string, unknown>>(
    view.options && typeof view.options === "object" && !Array.isArray(view.options) ? view.options as Record<string, unknown> : {},
  );
  const current = options[layout] && typeof options[layout] === "object" && !Array.isArray(options[layout]) ? options[layout] as Record<string, unknown> : {};
  // A board that never chose its fields shows the default ones; the sheet shows them ticked.
  const boardDefaults = () => boardDefaultProperties(columns, titleColumn, typeof current.groupColumn === "string" ? current.groupColumn : undefined, Array.isArray(view.hiddenColumns) ? view.hiddenColumns as string[] : []);
  const properties = Array.isArray(current.properties) ? current.properties.filter((id): id is string => typeof id === "string") : layout === "board" ? boardDefaults() : [];
  const update = (patch: Record<string, unknown>) => setOptions(previous => ({ ...previous, [layout]: { ...(layout === "gallery" ? { properties: [], size: "medium" } : layout === "board" ? { groupColumn: "", hiddenGroups: [], collapsedGroups: [], properties } : layout === "calendar" ? { dateColumn: "", mode: "month" } : layout === "timeline" ? { startColumn: "", zoom: "week", properties: [] } : { properties: [] }), ...current, ...patch } }));
  return <GlobalDrawer presentation="sheet" label="View layout" onClose={onClose}>
    <form className="key-property-editor key-db-sheet" onSubmit={event => {
      event.preventDefault();
      onClose();
      void onSave({ ...view, layout, options }).catch(() => toast("Could not save the view. Try again."));
    }}>
      <SheetHeader title="View layout" onClose={onClose} />
      <div className="key-property-body">
      <label>Layout<Select aria-label="Layout" value={layout} onChange={event => setLayout(event.target.value as Layout)}>
        <option value="table">Table</option><option value="board">Board</option><option value="list">List</option><option value="gallery">Gallery</option><option value="calendar">Calendar</option><option value="timeline">Timeline</option>
      </Select></label>
      {layout === "board" && <label>Group column<Select aria-label="Group column" value={typeof current.groupColumn === "string" ? current.groupColumn : ""} onChange={event => update({ groupColumn: event.target.value })}><option value="">Choose a column</option>{columns.filter(column => ["select", "checkbox", "relation"].includes(column.type)).map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</Select></label>}
      {layout === "calendar" && <label>Date column<Select aria-label="Date column" value={typeof current.dateColumn === "string" ? current.dateColumn : ""} onChange={event => update({ dateColumn: event.target.value })}><option value="">Choose a column</option>{columns.filter(column => column.type === "date").map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</Select></label>}
      {layout === "timeline" && <><label>Start column<Select aria-label="Start column" value={typeof current.startColumn === "string" ? current.startColumn : ""} onChange={event => update({ startColumn: event.target.value })}><option value="">Choose a column</option>{columns.filter(column => column.type === "date").map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</Select></label><label>End column<Select aria-label="End column" value={typeof current.endColumn === "string" ? current.endColumn : ""} onChange={event => update({ endColumn: event.target.value || undefined })}><option value="">Use start range</option>{columns.filter(column => column.type === "date").map(column => <option key={column.id} value={column.id}>{column.name}</option>)}</Select></label></>}
      {layout !== "table" && layout !== "calendar" && <fieldset><legend>Properties</legend>{columns.filter(column => column.id !== titleColumn).map(column =>
        <label key={column.id}><Input type="checkbox" checked={properties.includes(column.id)} onChange={event => update({ properties: event.target.checked ? [...properties, column.id] : properties.filter(id => id !== column.id) })} />{column.name}</label>,
      )}</fieldset>}
      {layout === "gallery" && <label>Card size<Select aria-label="Card size" value={current.size === "small" || current.size === "large" ? current.size : "medium"} onChange={event => update({ size: event.target.value })}>
        <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
      </Select></label>}
      </div>
      <SheetFooter><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary">Save</Button></SheetFooter>
    </form>
  </GlobalDrawer>;
}
