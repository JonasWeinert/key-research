// Key's citation finder in a window of its own, over another app: Key Cite in Word asks for it
// (office.citation.pick, main/shell-main.ts's openCiteFinder), as Zotero's quick format bar comes
// up over Word. It is the finder documents and notes show (org.key.citations' CiteFinderPanel,
// the search picker in cite mode), on the workspace the add-in is paired with. Picked, removed
// (edit) or cancelled, the answer goes back to main, which closes the window.
import { useEffect, useRef, useState } from "react";
import type { Invoke } from "./library-api";
import { useCitationsFinder } from "./contributions/citations";
import type { CiteItem } from "../../../../../../plugins/org.key.citations/ui/api";
import { Waiting } from "./motion";
import "./cite-finder-window.css";

interface Request {
  workspaceId: string;
  options: { mode?: "insert" | "edit"; initial?: CiteItem[]; query?: string; cited?: { id: string; count: number }[]; context?: { before: string; after: string }; styleClass?: "in-text" | "note"; style?: string; locale?: string; documentItems?: unknown[] };
}

const bridge = () =>
  (window as unknown as { key: { citeFinderRequest(): Promise<Request>; citeFinderDone(items: CiteItem[] | null): Promise<void>; invoke<T>(command: string, args?: unknown, workspaceId?: string): Promise<T> } }).key;
/** The library's commands in the request's workspace, as the shell's windows call them. */
const invoke: Invoke = (command, args, workspaceId) => bridge().invoke(command, args, workspaceId);

export default function CiteFinderWindow() {
  const [request, setRequest] = useState<Request | null>(null);
  const [problem, setProblem] = useState("");
  const answered = useRef(false);
  const answer = (items: CiteItem[] | null) => {
    if (answered.current) return;
    answered.current = true;
    void bridge().citeFinderDone(items);
  };
  useEffect(() => {
    void bridge()
      .citeFinderRequest()
      .then(setRequest, (e) => setProblem(String((e as Error)?.message ?? e)));
    const escape = (event: KeyboardEvent) => event.key === "Escape" && !event.defaultPrevented && answer(null);
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  // org.key.citations' finder; while Citations is off there is none, and the window says so.
  const finder = useCitationsFinder();
  const Panel = finder?.CiteFinderPanel;
  const o = request?.options;
  return (
    <main className="kx-cite-window" aria-label={o?.mode === "edit" ? "Edit citation" : "Insert citation"}>
      <div className="kx-cite-window-grip" aria-hidden />
      {problem || (request && !Panel) ? (
        <p className="kx-cite-window-note">{problem || "Citations is turned off in Key. Turn it on in Settings › Plugins to cite from Word."}</p>
      ) : !request || !Panel ? (
        <p className="kx-cite-window-note">
          <Waiting size={14} /> Opening Key’s citation finder…
        </p>
      ) : (
        <Panel
          invoke={invoke}
          workspaceId={request.workspaceId}
          mode={o?.mode}
          initial={o?.initial}
          query={o?.query}
          cited={o?.cited}
          context={o?.context}
          styleClass={o?.styleClass}
          style={o?.style}
          locale={o?.locale}
          documentItems={o?.documentItems}
          onCommit={(items) => answer(items)}
          onCancel={() => answer(null)}
        />
      )}
    </main>
  );
}
