// After a desktop command succeeds, the kernel names its facts (crates/key-kernel/src/facts.rs:
// which windows refresh, which reviews compare again, which readers follow a shared file),
// journals them and main delivers them on the event bus. No domain edits live here.
import type { EventBus } from "./kernel/bus";

export function commandNotifications(deps: { bus: Pick<EventBus, "command">; followSharedFiles(workspaceId: string): unknown }) {
  return async (command: string, args: Record<string, any>, result: any, targetWorkspace: string): Promise<void> => {
    const { followSharedFiles } = await deps.bus.command(command, args, result, targetWorkspace);
    // A linked pair's shared file replaced: open readers of it follow (the action review.reader.follow).
    if (followSharedFiles) void deps.followSharedFiles(targetWorkspace);
  };
}
