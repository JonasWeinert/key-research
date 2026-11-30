import { expect, it } from "vitest";
import { fileRequest } from "./file-transport";
it("moves large saves into binary without changing text or scheduling options", () => {
  const args = { id: "file", text: '"\nα'.repeat(512 * 1024), encoding: "utf8", expected: { hash: "known" } };
  const request = fileRequest("file_text_save", args, { priority: "interactive" });
  expect(request.args).toEqual({}); expect(request.options?.priority).toBe("interactive");
  expect(JSON.parse(Buffer.from(request.options!.binary!).toString())).toEqual(args);
  const small = { text: "small" }; expect(fileRequest("file_text_save",small).args).toBe(small);
  expect(fileRequest("unrelated",args).args).toBe(args);
});
it("moves a typed action's large parameters into binary, keeping its name and transport hints", () => {
  const params = { workspaceId: "w", id: "file", text: "x".repeat(600 * 1024), encoding: "utf8", expected: {} };
  const request = fileRequest("actions_run", { action: "library.file.text.save", params, $background: false }, { gesture: true });
  expect(request.args).toEqual({ action: "library.file.text.save", $background: false }); expect(request.options?.gesture).toBe(true);
  expect(JSON.parse(Buffer.from(request.options!.binary!).toString())).toEqual(params);
  const small = { action: "library.file.text.save", params: { ...params, text: "x" } };
  expect(fileRequest("actions_run", small).args).toBe(small);
});
