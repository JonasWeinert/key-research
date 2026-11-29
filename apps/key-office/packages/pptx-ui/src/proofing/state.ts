// Check Spelling as You Type on the slide: each editor's proofing as the host last sent it
// (`patch.proofing`, also in `doc.patch` events while checks finish), kept for the current slide
// only, drawn as squiggles (`editor.setDecorations("pptx.proofing", …)`) and read by the status
// bar, the context menu and Review › Proofing. The host's `proof.*` commands go through `proofHost`.
import { useSyncExternalStore } from "react";
import type { Patch } from "@key/office-kit/engine/protocol";
import type { EditorController } from "@key/office-kit/state/editor";
import type { HostCommands, ProofMark, Proofing } from "../engine/protocol";
import type { PptxController } from "../state/controller";
import { squiggles } from "./marks";

export interface ProofState {
  /** The current slide's marks (shapes, cells, notes), null until the host sends them for it. */
  proofing: Proofing | null;
  /** Check Spelling as You Type (the host's `proof.check`; on unless turned off). */
  on: boolean;
}

/** The marks after `next` arrived: a check still running (`pending`) keeps the slide's last marks
 *  its partial answer doesn't have yet, so squiggles don't flicker while a paragraph is re-checked. */
export function mergeProofing(prev: Proofing | null, next: Proofing): Proofing {
  if (!next.pending || !prev || prev.surface !== next.surface) return next;
  const ids = new Set(next.marks.map((m) => m.id));
  const kept: ProofMark[] = prev.marks.filter((m) => !ids.has(m.id));
  return kept.length ? { ...next, marks: [...next.marks, ...kept] } : next;
}

/** Whether the canvas shows slides (not a master view, whose surfaces aren't the slides proofing names). */
const showsSlides = (editor: PptxController) => {
  const mode = editor.deck.deckView?.mode;
  return !mode || mode === "slides" || mode === "normal";
};

class ProofStore {
  state: ProofState = { proofing: null, on: true };
  private listeners = new Set<() => void>();
  constructor(private editor: PptxController) {
    editor.onPatch((p) => {
      const next = (p as unknown as { proofing?: Proofing }).proofing;
      if (next) this.receive(next);
      // The host reports Check Spelling as You Type with the commands' states.
      const on = p.commands?.["proof.check"]?.checked;
      if (typeof on === "boolean" && on !== this.state.on) this.set({ on });
    });
    editor.subscribeDeck(() => {
      // Another slide: its marks come with the host's next proofing.
      const pr = this.state.proofing;
      if (pr && (pr.surface !== editor.deck.current || !showsSlides(editor))) this.set({ proofing: null });
    });
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  get = () => this.state;
  receive(next: Proofing): void {
    // Marks of a slide the canvas no longer shows (a late check) are dropped.
    if (next.surface !== this.editor.deck.current) return;
    this.set({ proofing: mergeProofing(this.state.proofing, next) });
  }
  set(next: Partial<ProofState>): void {
    const before = this.state.proofing;
    this.state = { ...this.state, ...next };
    if (this.state.proofing !== before) {
      const pr = this.state.proofing;
      this.editor.setDecorations("pptx.proofing", pr && showsSlides(this.editor) ? squiggles(pr, this.editor.deck.current) : null);
    }
    for (const l of this.listeners) l();
  }
}

const stores = new WeakMap<EditorController, ProofStore>();

/** The editor's proofing (made, and listening to its patches, on first use). */
export function proofStore(editor: EditorController): ProofStore {
  let s = stores.get(editor);
  if (!s) {
    s = new ProofStore(editor as PptxController);
    stores.set(editor, s);
  }
  return s;
}

export function useProofing(editor: EditorController): ProofState {
  const s = proofStore(editor);
  return useSyncExternalStore(s.subscribe, s.get);
}

/** Check Spelling as You Type, for the ribbon's check box. */
export const proofingOn = (editor: EditorController): boolean => proofStore(editor).state.on;

type ProofCommand = "proof.check" | "proof.suggest" | "proof.replace" | "proof.ignore" | "proof.learn" | "proof.list";

/** Runs a host `proof.*` command on the editor's deck; the ones that change something apply their patch. */
export async function proofHost<C extends ProofCommand>(
  editor: EditorController,
  command: C,
  args: Omit<HostCommands[C]["args"], "doc">,
  /** Runs with the answer before its patch is applied (state the patch's re-render reads). */
  first?: (result: HostCommands[C]["result"]) => void,
): Promise<HostCommands[C]["result"]> {
  const run = editor.client.run.bind(editor.client) as unknown as (c: string, a: unknown) => Promise<HostCommands[C]["result"]>;
  const r = await run(command, { doc: editor.state.doc, ...args });
  first?.(r);
  const patch = (r as { patch?: unknown } | null)?.patch;
  if (patch) editor.apply(patch as Patch);
  return r;
}

/** `proof.check`: turns Check Spelling as You Type on or off (no `value` toggles). */
export async function setProofing(editor: EditorController, value?: boolean): Promise<boolean> {
  const r = await proofHost(editor, "proof.check", value === undefined ? {} : { value }, (x) => proofStore(editor).set({ on: x.on }));
  return r.on;
}
