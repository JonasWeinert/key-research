// @vitest-environment jsdom
// R21: with the host's rich comment field the Comments panes keep their drafts and writes, and
// the file gets the comment's plain text: an edit writes once on blur, an unchanged comment
// writes nothing, and a reply posts its text on ⌘↩.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { CommentFieldProps, HostComments } from "../host/integration";
import { CommentMessage, ReplyBox, type Drafts } from "./threads";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

/** A field that exposes its callbacks, standing in for the notes' comment editor. */
let field: CommentFieldProps | undefined;
const comments: HostComments = {
  Field: (props) => {
    field = props;
    return <div data-testid="rich">{props.value}</div>;
  },
  text: (markdown) => markdown.replace(/\*\*/g, "").trim(),
};

function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
}

it("writes an edited comment's plain text once on blur, and nothing when the text is unchanged", async () => {
  const commit = vi.fn(async () => {});
  const drafts: Drafts = new Map();
  mount(<CommentMessage c={{ id: 7, author: "Ada", resolved: false, text: "Glazes" }} editable drafts={drafts} commit={commit} onDone={() => {}} onError={() => {}} comments={comments} />);
  expect(document.querySelector("textarea")).toBeNull();
  act(() => field!.onChange("**Glazes**"));
  await act(async () => field!.onBlur!());
  expect(commit).not.toHaveBeenCalled();
  act(() => field!.onChange("**Which** glazes?"));
  expect(drafts.get("edit:7")?.text).toBe("Which glazes?");
  await act(async () => field!.onBlur!());
  expect(commit).toHaveBeenCalledWith(7, "Which glazes?");
  expect(drafts.has("edit:7")).toBe(false);
});

it("posts a reply's plain text on ⌘↩", async () => {
  const post = vi.fn(async () => {});
  const drafts: Drafts = new Map([["reply:3", { id: 3, kind: "reply" as const, text: "draft" }]]);
  mount(<ReplyBox root={3} drafts={drafts} post={post} onDone={() => {}} onError={() => {}} comments={comments} />);
  act(() => field!.onChange("**See** Smith 2020"));
  await act(async () => field!.onSubmit!("**See** Smith 2020"));
  expect(post).toHaveBeenCalledWith("See Smith 2020");
  expect(drafts.has("reply:3")).toBe(false);
});
