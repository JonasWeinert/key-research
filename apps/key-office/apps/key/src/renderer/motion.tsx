import { ActionMark, useActionOn } from "@key-reader/ui/Motion";
import { Icon } from "./icons";

// Key's motion set for the shell and the plugins: waits, progress and the one-shots that answer an
// action. The drawings live beside the icon set (@key-reader/ui/Motion); design in
// docs/design/icon-options/full-set.html.
export {
  ActionMark,
  ACTION_KINDS,
  ProgressBar,
  ProgressChips,
  ProgressDots,
  ProgressPage,
  ProgressRing,
  ProgressSpines,
  ProgressStages,
  ProgressSteps,
  Waiting,
  WAITING_KINDS,
  useActionMark,
  useActionOn,
  type ActionKind,
  type ProgressStage,
  type WaitingKind,
} from "@key-reader/ui/Motion";

/** A star toggle's icon: it pops when the star is given. `scope` is the starred thing's id. */
export function StarMark({ on, size = 16, scope }: { on: boolean; size?: number; scope?: string | number }) {
  const popped = useActionOn(on, 1400, scope);
  return popped ? <ActionMark kind="starred" size={size} /> : <Icon name="star" size={size} filled={on} />;
}
