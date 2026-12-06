// The pane's open editor, for the ribbon's commands (commands.ts), which run in the same page
// (Word's shared runtime) and so reach the same citations.
import type { WordEditor } from "./editor";

let current: WordEditor | null = null;
const waiting: ((w: WordEditor) => void)[] = [];

export function setSession(word: WordEditor | null): void {
  current = word;
  if (word) waiting.splice(0).forEach((resolve) => resolve(word));
}
export const session = (): WordEditor | null => current;
/** The editor once the pane is connected to Key. */
export function whenConnected(): Promise<WordEditor> {
  return current ? Promise.resolve(current) : new Promise((resolve) => waiting.push(resolve));
}
