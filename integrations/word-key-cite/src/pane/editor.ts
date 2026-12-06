// The editor Key's citation code runs on, for a document Word owns: office-kit's own
// EditorController (panes, dialogs, `ui.cite.*` commands, the registry the Citations group, pane,
// Check References and Convert are registered in) with a host that has nothing to run, since
// Word holds the document. Its revision moves when the document changes (the pane's own writes,
// and Word's selection moving as the person writes), so Key's citation session lists the
// citations again, as it does after each edit in Key's editor; the target's own revision moves
// with the pane's writes only (an insert waiting on Key's finder is kept).
import { EngineClient, type Transport } from "@key/office-kit/engine/client";
import type { Patch } from "@key/office-kit/engine/protocol";
import type { CitationProvider } from "@key/office-kit/host/integration";
import type { CitationData } from "@key/office-kit/citations/model";
import { EditorController, EditorRegistry, kitRegistry } from "@key/office-kit/state/editor";
import { registerCitations } from "@key/office-kit/citations";
import "@key/office-kit/dialogs/host";
import type { KeyApi } from "./key-api";
import { WordCitationTarget } from "./word-target";

declare const Office: any;

/** No engine here: commands the kit sends answer "unsupported" (and a no-change patch). */
class WordTransport implements Transport {
  constructor(private readonly patch: () => Patch) {}
  async invoke(command: string): Promise<{ result: unknown }> {
    if (command === "cmd.states") return { result: {} };
    if (command === "cmd.run" || command === "cmd.preview") return { result: { value: null, patch: this.patch() } };
    throw new Error(`unsupported: ${command}`);
  }
  onEvent(): () => void {
    return () => undefined;
  }
}

export const wordRegistry = new EditorRegistry(kitRegistry);
registerCitations(wordRegistry, { tab: "Key", insertHint: "Choose Insert Citation on the Key tab to cite a work from your library." });

export interface WordEditor {
  editor: EditorController;
  api: KeyApi;
  target: WordCitationTarget;
  /** Stops listening to Word. */
  dispose(): void;
}

export function wordEditor(api: KeyApi, provider: CitationProvider, notify: (message: string, kind?: "info" | "warning" | "error") => void, title: string): WordEditor {
  // rev: every change (the editor's patches, so Key lists again); own: the pane's writes only.
  let rev = 1;
  let own = 1;
  let editor: EditorController;
  const patch = (): Patch =>
    ({ doc: 1, rev, dirty: false, selection: { caret: null, collapsed: true, rects: [] }, format: {} as Patch["format"] }) as Patch;
  const seen = () => {
    rev++;
    editor?.apply(patch());
  };
  const changed = () => {
    own++;
    seen();
  };
  const target: WordCitationTarget = new WordCitationTarget({
    api,
    revision: () => own,
    seen: () => rev,
    changed,
    csl: async (ids): Promise<unknown[]> => {
      const library: unknown[] = await provider.cslJson(ids.filter((id) => !id.startsWith("doc:"))).catch(() => []);
      const data: CitationData | null = await target.getData().catch(() => null);
      const own = ((data?.items ?? []) as { id?: string }[]).filter((i) => i.id && ids.includes(String(i.id)));
      return [...library, ...own];
    },
  });
  wordRegistry.citationTarget = () => target;
  editor = new EditorController(
    new EngineClient(new WordTransport(patch)),
    { citations: provider, notify: (message, kind) => notify(message, kind) },
    { doc: 1, title, pages: [], patch: patch() },
    wordRegistry,
  );
  // The person writing in Word moves the selection: Key lists the citations again a moment later.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const moved = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(seen, 600);
  };
  Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, moved);
  return {
    editor,
    api,
    target,
    dispose: () => {
      if (timer) clearTimeout(timer);
      Office.context.document.removeHandlerAsync(Office.EventType.DocumentSelectionChanged, { handler: moved });
    },
  };
}
