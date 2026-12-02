// Commands that take a file, run without one (Insert › Pictures / Video / Audio, Change Picture,
// Browse for Themes, Compare; and Crop): PowerPoint's file dialog first — the host's (a path the engine
// reads), else the browser's (the bytes) — then the command with it. With `path` or `data` given
// they go straight to the engine. Several pictures go in as one undo step.
import { obj, runSteps } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { registerUiCommand } from "../../state/controller";
import { pickFiles } from "./common";

export const PICTURE_FILES = { name: "Pictures", extensions: ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "svg", "webp", "emf", "wmf", "ico"] };
export const VIDEO_FILES = { name: "Video", extensions: ["mp4", "m4v", "mov", "webm", "avi", "wmv", "mpg", "mpeg", "mkv"] };
export const AUDIO_FILES = { name: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "wma", "ogg", "oga", "flac", "aif", "aiff"] };
export const THEME_FILES = { name: "Themes and presentations", extensions: ["thmx", "potx", "pptx", "pptm"] };
export const DECK_FILES = { name: "Presentations", extensions: ["pptx", "pptm", "potx", "ppsx"] };

/** Whether a command's params already name its file. */
export const hasFile = (params: unknown): boolean => {
  const p = obj(params);
  return (typeof p.path === "string" && p.path !== "") || (typeof p.data === "string" && p.data !== "");
};

/** The engine's steps for the files picked: each file's `path` or `data` and `name` on the params. */
export function fileSteps(id: string, params: unknown, files: ({ path: string; name: string } | { data: string; name: string })[]): [string, unknown][] {
  const p = obj(params);
  return files.map((f) => [id, { ...p, ...f }]);
}

function withFile(id: string, filter: { name: string; extensions: string[] }, multiple = false): void {
  registerUiCommand(id, async (editor: EditorController, params?: unknown) => {
    if (hasFile(params)) {
      const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
      editor.apply(patch);
      return;
    }
    const files = await pickFiles(editor, filter, multiple);
    if (files.length) await runSteps(editor, fileSteps(id, params, files));
  });
}

withFile("insert.picture", PICTURE_FILES, true);
withFile("insert.video", VIDEO_FILES);
withFile("insert.audio", AUDIO_FILES);
withFile("picture.change", PICTURE_FILES);
withFile("design.browseTheme", THEME_FILES);
withFile("review.compare", DECK_FILES);

// Picture Format › Crop: crop mode on the slide (the host's `picture.cropMode`: marks on the
// picture, dragged by the canvas, Enter or Esc to finish); without it, Format Picture.
registerUiCommand("ui.crop", async (editor: EditorController) => {
  try {
    const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: "picture.cropMode", params: { value: true } });
    editor.apply(patch);
    editor.focus();
  } catch (e) {
    editor.host.notify?.(e instanceof Error ? e.message : String(e), "info");
    editor.togglePane("formatShape", true);
  }
});
