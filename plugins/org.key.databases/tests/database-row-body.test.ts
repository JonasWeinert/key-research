import { expect, it, vi } from "vitest";
import { DatabaseRowBodyWriter } from "../ui/database-row-body";
import type { DatabaseClient, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
it("serializes body writes and retries the latest draft after a failure", async () => {
  const apply = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ revision: 2 });
  const writer = new DatabaseRowBodyWriter({ apply } as unknown as ReturnType<typeof databaseCommands>, { databaseId: "db", revision: 1 } as DatabaseClient, "row", "old");
  await expect(writer.write("new")).rejects.toThrow("offline");
  await writer.flush();
  expect(apply).toHaveBeenLastCalledWith("db", 1, [{ type: "setBody", rowId: "row", body: "new" }]);
  expect(apply).toHaveBeenCalledTimes(2);
});
it("waits for in-flight body writes before closing and keeps their order", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const apply = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ revision: 3 });
  const writer = new DatabaseRowBodyWriter({ apply } as unknown as ReturnType<typeof databaseCommands>, { databaseId: "db", revision: 1 } as DatabaseClient, "row", "old");
  const first = writer.write("first");
  const second = writer.write("second");
  const closed = vi.fn();
  const flush = writer.flush().then(closed);
  await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
  expect(closed).not.toHaveBeenCalled();
  finish();
  await Promise.all([first, second, flush]);
  expect(apply.mock.calls.map(call => call[2][0].body)).toEqual(["first", "second"]);
  expect(closed).toHaveBeenCalledOnce();
});
