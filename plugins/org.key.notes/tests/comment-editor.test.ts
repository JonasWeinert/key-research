// @vitest-environment jsdom
import { afterAll, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildSchemaExtensions, serializeNote } from "../ui/note-editor/schema";
import { COMMENT_SLASH_IDS, commentSlashItems } from "../ui/note-editor/menus";
import { commentEditorProps } from "../ui/note-editor/CommentEditor";

const editor = new Editor({ extensions: buildSchemaExtensions(), content: "" });
afterAll(() => editor.destroy());

// R21: the comment editor is the note editor with the comment preset.
it("sets the comment preset, keeping the host's own props", () => {
  const props = commentEditorProps({ value: "", onChange: () => {}, onSubmit: () => {}, searchSources: async () => [], resolveSource: async () => undefined, onOpenSource: () => {}, className: "x" });
  expect(props).toMatchObject({ variant: "comment", compact: true, className: "ne-comment x" });
  expect(props.placeholder).toBeTruthy();
});

it("offers a shorter slash menu with citations and links", () => {
  const ids = commentSlashItems().map((item) => item.id);
  expect(ids).toEqual(expect.arrayContaining(["cite-source", "link-source", "bullet"]));
  expect(ids).not.toContain("h1");
  expect(ids.length).toBe(COMMENT_SLASH_IDS.length);
});

it("reads an existing comment written in the readers' older dialect unchanged", () => {
  const old = "A **strong** point, _see_ the `code` here.";
  editor.commands.setContent(old, { contentType: "markdown" });
  const marks = ((editor.getJSON().content?.[0]?.content ?? []) as { text?: string; marks?: { type: string }[] }[]).flatMap((n) => (n.marks ?? []).map((m) => `${m.type}:${n.text}`));
  expect(marks).toEqual(["bold:strong", "italic:see", "code:code"]);
  // Saved as note Markdown (italic is written `*see*`), which reads back the same.
  expect(serializeNote(editor).trim()).toBe("A **strong** point, *see* the `code` here.");
});
