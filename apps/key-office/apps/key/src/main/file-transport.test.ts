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
