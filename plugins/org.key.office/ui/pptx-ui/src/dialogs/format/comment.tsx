// New Comment (Review/Insert › New Comment, the context menu). `comment.add` without text opens the
// Comments pane with a draft when one is registered (the pane's own `ui.comments.draft`, else just
// the pane), and this dialog otherwise; with text or Markdown it goes to the engine as it is.
// R21: a comment written from Markdown keeps plain text in the file and its Markdown as a
// record the engine hands back (`rich`), kept by the host on the deck's file (keepRichComment).
import { useState } from "react";
import { TextArea } from "@key/office-kit/dialogs/fields";
import { Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog, registerUiCommand } from "../../state/controller";
import { seedOf, type P } from "./params";

/** Where `comment.add` goes: the engine (it has text or Markdown), the Comments pane, or the dialog. */
export function commentRoute(params: unknown, hasPane: boolean): "engine" | "pane" | "dialog" {
  const p = (params && typeof params === "object" ? params : {}) as P;
  if ((typeof p.text === "string" && p.text.trim()) || (typeof p.markdown === "string" && p.markdown.trim())) return "engine";
  return hasPane ? "pane" : "dialog";
}

/** Keeps the rich record `comment.add` / `comment.reply` answered with, where the host keeps
 *  them (a deck outside the workspace's linked folders keeps its comments plain). */
export async function keepRichComment(editor: EditorController, value: unknown): Promise<void> {
  const rich = (value as { rich?: { collection?: unknown; id?: unknown; data?: { markdown?: unknown; text?: unknown } } } | null)?.rich;
  const put = editor.host.comments?.records?.put;
  if (!put || !rich || typeof rich.id !== "string" || typeof rich.collection !== "string" || typeof rich.data?.markdown !== "string" || typeof rich.data.text !== "string") return;
  await put({ collection: rich.collection, id: rich.id, data: { markdown: rich.data.markdown, text: rich.data.text } }).catch(() => {});
}

registerUiCommand("comment.add", async (editor: EditorController, params?: unknown) => {
  const route = commentRoute(params, !!editor.registry.paneFor("comments"));
  if (route === "engine") {
    const { value, patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "comment.add", params });
    editor.apply(patch);
    await keepRichComment(editor, value);
    return;
  }
  if (route === "pane") {
    editor.togglePane("comments", true);
    const draft = editor.registry.uiCommand("ui.comments.draft");
    if (draft) await draft(editor, params);
    return;
  }
  editor.openDialog("comment", (params as P | undefined) ?? {});
});

const CommentDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  const [text, setText] = useState("");
  // R21: the host's rich comment field (the notes' comment editor) when it has one, posted as
  // Markdown (the engine writes its plain text to the slide and answers the rich record).
  const comments = editor.host.comments;
  const plain = comments ? comments.text(text) : text.trim();
  const post = async () => {
    if (!plain.trim()) return;
    const params: P = comments ? { markdown: text.trim() } : { text: plain };
    for (const k of ["x", "y", "id"]) if (typeof seed[k] === "number") params[k] = seed[k];
    await editor.run("comment.add", params);
    close();
  };
  return (
    <Sheet
      title="New Comment"
      width={400}
      close={close}
      name="comment"
      okLabel="Post"
      okDisabled={!plain.trim()}
      onOk={post}
    >
      {comments ? (
        <comments.Field label="Comment" placeholder="Start a conversation" autoFocus value={text} onChange={setText} onSubmit={() => void post()} onCancel={close} className="kdxp-rich kpx-comment-rich" />
      ) : (
        <TextArea value={text} onChange={setText} rows={5} placeholder="Start a conversation" label="Comment" />
      )}
    </Sheet>
  );
};

registerDialog("comment", CommentDialog);
