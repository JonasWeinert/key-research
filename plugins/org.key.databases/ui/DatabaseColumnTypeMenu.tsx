import { Button } from "@key/design-system";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { COLUMN_TYPE_LABELS, DATABASE_COLUMN_TYPES, columnTypeIcon } from "./database-column-model";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";

export function DatabaseColumnTypeMenu({ x, y, onChoose, onClose }: {
  x: number; y: number; onChoose: (type: string) => void; onClose: () => void;
}) {
  return <ContextMenu x={x} y={y} label="Column type" onClose={onClose}>{close => <>
    {DATABASE_COLUMN_TYPES.map(type => <Button type="button" role="menuitem" key={type} onClick={() => { close(); onChoose(type); }}>
      <Icon name={columnTypeIcon(type)} size={13} /> {COLUMN_TYPE_LABELS[type]}
    </Button>)}
  </>}</ContextMenu>;
}
