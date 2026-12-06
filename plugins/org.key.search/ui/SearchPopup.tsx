// The search window (⌘P Open quickly, ⌘⇧F Search, ⌘K Commands): the search picker
// (search-picker/SearchPicker.tsx) in search mode, in a window over the app sized to it.
import { GlobalDialog } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { FindState } from "./global-search";
import type { Command } from "../../../apps/key-office/apps/key/src/renderer/Palette";
import { SearchPicker } from "./search-picker/SearchPicker";

export interface SearchPopupProps {
  invoke: Invoke;
  workspaceId: string;
  label: string;
  placeholder: string;
  /** Kinds and filters it starts with, and text already typed (a selection looked up). */
  start: Omit<FindState, "text"> & { text?: string };
  commands?: Command[];
  /** Commands lead (⌘K); otherwise they show only when they match. */
  commandsFirst?: boolean;
  onClose: () => void;
  /** Opens the search as a tab (⌘⇧↩). */
  onExpand?: (state: FindState) => void;
}

export default function SearchPopup({ label, ...props }: SearchPopupProps) {
  return (
    <GlobalDialog label={label} onClose={props.onClose}>
      <SearchPicker mode="search" {...props} label={props.placeholder} />
    </GlobalDialog>
  );
}
