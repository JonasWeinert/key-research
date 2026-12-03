// Slide pictures for the rail and the sorter: one ThumbStore per deck (the kit's), kept by slide
// id when the back-end gives ids (moving a slide keeps its picture), drawn at the slide's
// revision (its `thumbRev`, else the page revision patches bump).
import { useEffect, useSyncExternalStore } from "react";
import { ThumbStore } from "@key/office-kit/canvas/thumbs";
import { useEditorState } from "@key/office-kit/state/editor";
import type { SlideInfo } from "../engine/deck";
import type { PptxController } from "../state/controller";

const stores = new WeakMap<PptxController, ThumbStore>();
export function thumbStore(editor: PptxController): ThumbStore {
  let s = stores.get(editor);
  if (!s) stores.set(editor, (s = new ThumbStore(editor.client, editor.state.doc, 360)));
  return s;
}
export function releaseThumbs(editor: PptxController): void {
  stores.get(editor)?.destroy();
  stores.delete(editor);
}

/** A slide's picture (or its blank frame while it renders), sized by the parent. */
export function SlideThumb({ editor, slide, index }: { editor: PptxController; slide: SlideInfo | undefined; index: number }) {
  const store = thumbStore(editor);
  useSyncExternalStore(store.subscribe, () => store.version);
  const pageRev = useEditorState((s) => s.pageRevs[index] ?? 0);
  const size = useEditorState((s) => s.pages[index]);
  const aspect = size ? size.h / size.w : 0.5625;
  const known = slide && slide.id >= 0;
  const rev = known ? slide.thumbRev : pageRev;
  const key = known ? `id:${slide.id}` : `page:${index}`;
  // Scrolled out of the rail or sorter: its picture is no longer drawn for it.
  useEffect(() => {
    store.show(key);
    return () => store.hide(key);
  }, [store, key]);
  const t = store.get(index, rev, aspect, key);
  return t ? <img className="kpx-thumb-img" src={t.url} alt="" draggable={false} /> : <span className="kpx-thumb-blank" aria-hidden="true" />;
}
