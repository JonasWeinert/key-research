import { Button } from "@key/design-system";
import { useEffect, useState } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { COLUMN_TYPE_LABELS, DATABASE_COLUMN_TYPES, columnTypeIcon } from "./database-column-model";
import { Icon, isIconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { useContributionPoint } from "../../../apps/key-office/apps/key/src/renderer/contributions/registry";
import { columnTypes, columnTypeKey, pluginColumnConfig, type PluginColumnConfig } from "../../../apps/key-office/apps/key/src/renderer/contributions/column-types";
import type { PluginField } from "./database-plugin-fields";

/** Key's column types, then plugins' (the shell's `columnTypes` point) under "Plugins". A
 *  plugin's type becomes a `plugin` column with its config. With `pluginFields`, the
 *  plugins' queryable fields follow under "Plugin fields": each becomes a read-only
 *  `pluginField` column showing that field of the row's item. */
export function DatabaseColumnTypeMenu({ x, y, onChoose, onChoosePluginField, pluginFields, onClose }: {
  x: number; y: number; onChoose: (type: string, config?: PluginColumnConfig) => void; onClose: () => void;
  onChoosePluginField?: (field: PluginField) => void;
  pluginFields?: () => Promise<PluginField[]>;
}) {
  useContributionPoint(columnTypes);
  const contributed = columnTypes.all();
  const [fields, setFields] = useState<PluginField[]>([]);
  useEffect(() => {
    let live = true;
    if (pluginFields && onChoosePluginField) void pluginFields().then(found => { if (live) setFields(found); });
    return () => { live = false; };
  }, [pluginFields, onChoosePluginField]);
  return <ContextMenu x={x} y={y} label="Column type" onClose={onClose}>{close => <>
    {DATABASE_COLUMN_TYPES.map(type => <Button type="button" role="menuitem" key={type} onClick={() => { close(); onChoose(type); }}>
      <Icon name={columnTypeIcon(type)} size={13} /> {COLUMN_TYPE_LABELS[type]}
    </Button>)}
    {contributed.length > 0 && <>
      <hr />
      <div className="kx-menu-heading" role="presentation">Plugins</div>
      {contributed.map(({ data }) => <Button type="button" role="menuitem" key={columnTypeKey(data)} onClick={() => { close(); onChoose("plugin", pluginColumnConfig(data)); }}>
        <Icon name={isIconName(data.icon) ? data.icon : "puzzle"} size={13} /> {data.title}
      </Button>)}
    </>}
    {fields.length > 0 && onChoosePluginField && <>
      <hr />
      <div className="kx-menu-heading" role="presentation">Plugin fields</div>
      {fields.map(field => <Button type="button" role="menuitem" key={field.key} title={`${field.label} from ${field.plugin}`} onClick={() => { close(); onChoosePluginField(field); }}>
        <Icon name={columnTypeIcon(field.type === "multiselect" ? "multiSelect" : field.type)} size={13} /> {field.label}
      </Button>)}
    </>}
  </>}</ContextMenu>;
}
