// The agent's icons are Key's own set (the terminal prompt and the thought bubble live there too).
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";

export type AgentIconName = IconName;

export function AgentIcon({ name, size = 16, className }: { name: AgentIconName; size?: number; className?: string }) {
  return <Icon name={name} size={size} className={className} />;
}
