// The search half of the shell's palette (Open Quickly, Commands, Send to…, adding to a canvas):
// the shared search in its sections and, when narrowed, everything with kind chips. The palette
// reaches it through `org.key.search.palette` and keeps only its commands while Search is off.
import { useMemo, type ReactNode } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { queryPattern } from "./search-highlight";
import { FoundList, foundKeys, useCollapsedGroups, visibleFound } from "./search-sections";
import { useUnifiedSearch, type Found, type SearchOptions } from "./unified-search";
import { EMPTY_FIND, useFind, type FindState } from "./global-search";
import { KindChips } from "./SearchPage";

export interface PaletteSearchArgs {
  invoke: Invoke;
  workspaceId: string;
  query: string;
  options?: SearchOptions;
  /** Everything with kind chips, from these kinds and filters; plain sections otherwise. */
  narrowed?: Omit<FindState, "text">;
  onNarrowed: (narrowed: Omit<FindState, "text">) => void;
}

export interface PaletteSearch {
  /** The found entries in the order the arrow keys walk them. */
  visible: Found[];
  /** The sections' own keys (⌥← folds one); true when it took the key. */
  keys: (event: React.KeyboardEvent, active: number, setActive: (index: number) => void) => boolean;
  /** The kind chips while narrowed. */
  chips: ReactNode;
  list: (props: { active: number; onActive: (index: number) => void; onPick: (found: Found, event: React.MouseEvent) => void; empty: ReactNode; optionId?: (index: number) => string }) => ReactNode;
}

export function usePaletteSearch({ invoke, workspaceId, query, options, narrowed, onNarrowed }: PaletteSearchArgs): PaletteSearch {
  const findState: FindState | undefined = narrowed && { ...narrowed, text: query };
  const plain = useUnifiedSearch(narrowed ? undefined : invoke, workspaceId, query, options);
  const everything = useFind(narrowed ? invoke : undefined, workspaceId, findState ?? EMPTY_FIND);
  const found = narrowed ? everything.found : plain;
  const { collapsed, toggle } = useCollapsedGroups();
  const q = query.trim();
  const pattern = useMemo(() => queryPattern(q), [q]);
  return {
    visible: visibleFound(found, collapsed),
    keys: (e, active, setActive) => foundKeys(e, found, collapsed, active, setActive, toggle),
    chips: narrowed && <KindChips result={everything} kinds={narrowed.kinds} onKinds={(kinds) => onNarrowed({ ...narrowed, kinds })} />,
    list: ({ active, onActive, onPick, empty, optionId }) => <FoundList found={found} active={active} onActive={onActive} onPick={onPick} empty={empty} pattern={pattern} optionId={optionId} />,
  };
}
