import { Button } from "@key/design-system";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { COLUMN_TYPE_LABELS, DATABASE_COLUMN_TYPES, columnTypeIcon } from "./database-column-model";
import { Icon, isIconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { useContributionPoint } from "../../../apps/key-office/apps/key/src/renderer/contributions/registry";
import { columnTypes, columnTypeKey, pluginColumnConfig, type PluginColumnConfig } from "../../../apps/key-office/apps/key/src/renderer/contributions/column-types";

/** Key's column types, then plugins' (the shell's `columnTypes` point) under "Plugins". A
 *  plugin's type becomes a `plugin` column with its config. */
export function DatabaseColumnTypeMenu({ x, y, onChoose, onClose }: {
  x: number; y: number; onChoose: (type: string, config?: PluginColumnConfig) => void; onClose: () => void;
}) {
  useContributionPoint(columnTypes);
  const contributed = columnTypes.all();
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
  </>}</ContextMenu>;
}
