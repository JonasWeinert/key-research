// Dialogs opened from a dialog (Modify Style → Format → Font…, Define New Bullet → Font…): the child
// is any registered dialog, shown over the parent; it resolves with what the child passed to its
// `onResult` prop, or null when cancelled. The parent stays open underneath.
import { EditorContext, type EditorController } from "../state/editor";
import { showPrompt } from "./prompt";

export interface ChildProps<T = unknown> {
  /** Present when opened as a child: hand the values back instead of running commands. */
  onResult?: (value: T) => void;
}

export function openChild<T = unknown>(editor: EditorController, id: string, props: Record<string, unknown> = {}): Promise<T | null> {
  const Component = editor.registry.dialogFor(id);
  if (!Component) return Promise.resolve(null);
  return showPrompt<T | null>((done) => (
    <EditorContext.Provider value={editor}>
      <Component editor={editor} props={{ ...props, onResult: (v: T) => done(v) }} close={() => done(null)} />
    </EditorContext.Provider>
  ));
}
