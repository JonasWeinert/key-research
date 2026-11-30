import { markdownToPlainText } from "./note-editor/plainText";
/** Lets the sidebar list refresh when a note is created, renamed or deleted. */
export const notesChanged = () => window.dispatchEvent(new Event("key:notes-changed"));
/** A note's text was saved; canvases showing it re-read it. */
export const noteSaved = (id: string) => window.dispatchEvent(new CustomEvent("key:note-saved", { detail: id }));
/** The title a note shows in lists: its own, else its first line of text. */
export const noteTitle = (n: { title: string; body: string }) => n.title || markdownToPlainText(n.body).split("\n")[0] || "Untitled note";
