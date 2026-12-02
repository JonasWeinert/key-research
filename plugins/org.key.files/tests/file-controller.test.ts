import { expect, it, vi } from "vitest";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { typedHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { FileController, type TextWindow } from "../ui/file-controller";
const document: TextWindow = { text: "old", encoding: "utf8", revision: { size: 3, modified: "1", identity: "1", changed: "1", hash: "a" }, offset: 0, nextOffset: 3, complete: true, editable: true };
it("serializes saves with each returned revision and preserves unsaved conflict text", async () => {
  const calls: unknown[] = [];
  let saves = 0;
  const invoke = vi.fn(async (command, args) => { if (command === "file_text_read") return structuredClone(document); calls.push(args); if (++saves === 3) throw Error("The file was changed in another app."); return { ...document.revision, hash: `saved${saves}` }; }) as Invoke;
  typedHost(invoke, FILE_ROUTES);
  const c = new FileController("workspace", "id", () => {});
  await c.load();
  const first = c.save("one"); await Promise.resolve();
  await Promise.all([first, c.save("two")]);
  expect((calls[1] as { expected: { hash: string } }).expected.hash).toBe("saved1");
  expect(c.state.dirty).toBe(false);
  expect(c.state.document?.text).toBe("two");
  await c.save("three");
  expect(c.state.conflict).toBe(true);
  expect(c.state.dirty).toBe(true);
  await c.diskChanged();
  expect(c.state.conflict).toBe(true);
  await c.reload();
  expect(c.state.conflict).toBe(false);
});
it("ignores stale reads and never saves partial windows", async () => {
  let finish!: (d: TextWindow) => void;
  const invoke = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue({ ...document, text: "current", complete: false, editable: false });
  typedHost(invoke, FILE_ROUTES);
  const c = new FileController("w", "id", () => {});
  const first = c.load();
  await c.load(); finish(document); await first;
  expect(c.state.document?.text).toBe("current");
  await c.save("partial overwrite");
  expect(invoke).toHaveBeenCalledTimes(2);
});
it("does not let a watcher read overwrite typing", async () => {
  let finish!: (d: TextWindow) => void;
  const invoke = vi.fn().mockResolvedValueOnce(document).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue(document.revision);
  typedHost(invoke, FILE_ROUTES);
  const c = new FileController("w", "id", () => {});
  await c.load(); const watcher = c.diskChanged(); await c.save("typed"); finish({ ...document, text: "stale" }); await watcher;
  expect(c.state.document?.text).toBe("typed");
});
it("finishes queued saves when its tab unmounts", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(document).mockResolvedValue(document.revision);
  const changed = vi.fn();
  typedHost(invoke, FILE_ROUTES);
  const c = new FileController("w", "id", changed);
  await c.load(); const saving = c.save("last keystroke"); c.dispose(); const count = changed.mock.calls.length; await saving;
  expect(invoke).toHaveBeenLastCalledWith("file_text_save", expect.objectContaining({ text: "last keystroke" }), "w");
  expect(changed).toHaveBeenCalledTimes(count);
});

it("coalesces edits waiting behind the file writer to the latest text", async () => {
  const invoke = vi.fn().mockResolvedValueOnce(document).mockResolvedValue(document.revision);
  typedHost(invoke, FILE_ROUTES);
  const c = new FileController("w","id",()=>{}); await c.load();
  await Promise.all([c.save("one"),c.save("two"),c.save("latest")]);
  expect(invoke).toHaveBeenCalledTimes(2); expect(invoke).toHaveBeenLastCalledWith("file_text_save",expect.objectContaining({text:"latest"}),"w");
  expect(c.state.dirty).toBe(false);
});

it("flush refuses a swallowed autosave failure before a run can start", async () => {
  const invoke = vi.fn(async (command: string) => {
    if (command === "file_text_read") return { text: "print(1)", encoding: "utf8", revision: { size: 8, modified: "1", identity: "f", changed: "1", hash: "h" }, offset: 0, nextOffset: 8, complete: true, editable: true };
    throw Error("The file was changed in another app");
  });
  typedHost(invoke, FILE_ROUTES);
  const controller = new FileController("w", "f", () => {}); controller.activate(); await controller.load();
  await controller.save("print(2)"); await expect(controller.flush()).rejects.toThrow("changed in another app"); controller.dispose();
});
