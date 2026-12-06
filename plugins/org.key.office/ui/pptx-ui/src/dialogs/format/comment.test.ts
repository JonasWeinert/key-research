// R21: a PowerPoint comment posted as Markdown goes to the engine, and the rich record the
// engine answers with is kept where the host keeps them; a malformed answer keeps nothing.
import { expect, it, vi } from "vitest";
import type { EditorController } from "@key/office-kit/state/editor";
import { commentRoute, keepRichComment } from "./comment";

it("routes Markdown to the engine and keeps the rich record it answers", async () => {
  expect(commentRoute({ markdown: "**hi**" }, true)).toBe("engine");
  expect(commentRoute({ markdown: "  " }, true)).toBe("pane");
  const put = vi.fn(async () => {});
  const editor = { host: { comments: { records: { put, list: async () => ({}) } } } } as unknown as EditorController;
  const rich = { collection: "comments", id: "s1:d:a:0", data: { markdown: "**hi**", text: "hi" } };
  await keepRichComment(editor, { index: 0, rich });
  expect(put).toHaveBeenCalledWith(rich);
  await keepRichComment(editor, { index: 0 });
  await keepRichComment(editor, { rich: { collection: "comments", id: 3, data: {} } });
  expect(put).toHaveBeenCalledTimes(1);
});
