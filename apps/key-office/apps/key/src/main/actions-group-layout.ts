/** Keep native placement, persistence and keyboard focus in the existing shell order. */
import { equalizeGroups, focusGroup, setGroupSizes, type WorkspaceTabsState } from "../shared/tab-model";

export function groupLayoutActions<W extends { state: WorkspaceTabsState }>(effects: {
  layout(window: W): void;
  place(window: W): void;
  changed(window: W): void;
  focusShown(window: W): void;
}) {
  return {
    focus(window: W, groupId: string, keyboard = false) {
      window.state = focusGroup(window.state, groupId);
      effects.layout(window);
      if (keyboard) effects.focusShown(window);
    },
    resize(window: W, sizes: number[], done: boolean) {
      window.state = setGroupSizes(window.state, sizes);
      effects.place(window);
      if (done) effects.changed(window);
    },
    equalize(window: W) {
      window.state = equalizeGroups(window.state);
      effects.layout(window);
    },
  };
}
