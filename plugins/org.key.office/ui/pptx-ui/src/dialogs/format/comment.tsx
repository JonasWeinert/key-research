// New Comment (Review/Insert › New Comment, the context menu). `comment.add` without text opens the
// Comments pane with a draft when one is registered (the pane's own `ui.comments.draft`, else just
// the pane), and this dialog otherwise; with text it goes to the engine as it is.
import { useState } from "react";
import { TextArea } from "@key/office-kit/dialogs/fields";
import { Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog, registerUiCommand } from "../../state/controller";
import { seedOf, type P } from "./params";

/** Where `comment.add` goes: the engine (it has text), the Comments pane, or the dialog. */
export function commentRoute(params: unknown, hasPane: boolean): "engine" | "pane" | "dialog" {
  const p = (params && typeof params === "object" ? params : {}) as P;
  if (typeof p.text === "string" && p.text.trim()) return "engine";
  return hasPane ? "pane" : "dialog";
}

registerUiCommand("comment.add", async (editor: EditorController, params?: unknown) => {
  const route = commentRoute(params, !!editor.registry.paneFor("comments"));
  if (route === "engine") {
    const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "comment.add", params });
    editor.apply(patch);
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
  // R21: the host's rich comment field (the notes' comment editor) when it has one; the slide's
  // comment is plain text (`comments.text`: citations keep their formatted text).
  const comments = editor.host.comments;
  const plain = comments ? comments.text(text) : text.trim();
  const post = async () => {
    if (!plain.trim()) return;
    const params: P = { text: plain };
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
