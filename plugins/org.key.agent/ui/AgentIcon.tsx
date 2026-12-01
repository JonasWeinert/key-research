// Key's icons, plus the few the agent needs that the shared set lacks, drawn on the same
// 16-unit grid with the same stroke (ui/glyphs.ts): a terminal prompt and a thought bubble.
import { glyphStroke } from "@key-reader/ui/Glyph";
import { Icon, isIconName, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";

const EXTRA = {
  terminal: "M3.75 2.25H12.25A1.75 1.75 0 0 1 14 4V12A1.75 1.75 0 0 1 12.25 13.75H3.75A1.75 1.75 0 0 1 2 12V4A1.75 1.75 0 0 1 3.75 2.25ZM4.75 6L6.75 8L4.75 10M8.25 10.25H11.25",
  thought: "M8 2.75C11 2.75 13.25 4.6 13.25 7S11 11.25 8 11.25C7.4 11.25 6.83 11.18 6.3 11.04L3.75 12.75L4.2 10.2C3.3 9.42 2.75 8.27 2.75 7C2.75 4.6 5 2.75 8 2.75ZM5.75 7H5.76M8 7H8.01M10.25 7H10.26",
} as const;

export type AgentIconName = IconName | keyof typeof EXTRA;

export function AgentIcon({ name, size = 16, className }: { name: AgentIconName; size?: number; className?: string }) {
  if (isIconName(name)) return <Icon name={name} size={size} className={className} />;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={glyphStroke(size)}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <path d={EXTRA[name as keyof typeof EXTRA]} />
    </svg>
  );
}
