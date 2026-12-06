// Key Cite's task pane: the pane column of Key's own document editor, in Word. Its panes are the
// editor's (office-kit's Citations and Check References, with their search, works, style,
// language and citation format), its dialogs the editor's (Convert Citations), and the citation
// bubble the editor's; Word's ribbon has the Key tab with the editor's References › Citations
// commands (commands.ts). Before that, Connect pairs Word with Key once.
import { useEffect, useMemo, useState } from "react";
import { EditorContext, useEditorState, type EditorController } from "@key/office-kit/state/editor";
import { CHECK_PANE, CITATIONS_PANE, CitationLayer, controllerFor } from "@key/office-kit/citations";
import { DialogHost } from "@key/office-kit/dialogs/host";
import { PaneTabs } from "@key/office-kit/panes/kit";
import { Icon } from "@key/office-kit/icons";
import { Waiting } from "../../../../plugins/org.key.pdf/ui/reader/ui/Motion";
import { forget, keyApi, pair, pairCode, saved, type KeyApi } from "./key-api";
import { wordCitationProvider } from "./provider";
import { wordEditor, type WordEditor } from "./editor";
import { Outputs } from "./Outputs";
import { setSession } from "./session";
import { notify, useToast } from "./toast";

type Tab = typeof CITATIONS_PANE | typeof CHECK_PANE | "outputs";

function start(api: KeyApi): WordEditor {
  const provider = wordCitationProvider(api, (m) => notify(m));
  const word = wordEditor(api, provider, notify, "Document");
  word.editor.togglePane(CITATIONS_PANE, true);
  return word;
}

export function App() {
  const [api, setApi] = useState<KeyApi | null>(() => {
    const p = saved();
    return p ? keyApi(p, () => setApi(null)) : null;
  });
  const word = useMemo(() => (api ? start(api) : null), [api]);
  useEffect(() => {
    setSession(word);
    return () => {
      word?.dispose();
      setSession(null);
    };
  }, [word]);
  const shown = useToast();
  return (
    <div className="kc-app">
      {word ? <Connected word={word} onDisconnect={() => (forget(), setApi(null))} /> : <Connect onPaired={(p) => setApi(keyApi(p, () => setApi(null)))} />}
      {shown && (
        <div className="kc-toast" data-kind={shown.kind} role="status">
          {shown.message}
        </div>
      )}
    </div>
  );
}

function Connected({ word, onDisconnect }: { word: WordEditor; onDisconnect: () => void }) {
  const editor = word.editor;
  return (
    <EditorContext.Provider value={editor}>
      <Panes editor={editor} onDisconnect={onDisconnect} />
      <CitationLayer />
      <DialogHost editor={editor} />
    </EditorContext.Provider>
  );
}

/** The editor's right-hand panes as tabs (the task pane is narrow), plus what Key sent to Word. */
function Panes({ editor, onDisconnect }: { editor: EditorController; onDisconnect: () => void }) {
  const panes = useEditorState((s) => s.panes);
  // The ribbon's Check References (and the group's) opens that pane: it comes to the front.
  const [tab, setTab] = useState<Tab>(CITATIONS_PANE);
  const [lastPanes, setLastPanes] = useState(panes);
  if (panes !== lastPanes) {
    setLastPanes(panes);
    const opened = panes.find((p) => !lastPanes.includes(p));
    if (opened === CITATIONS_PANE || opened === CHECK_PANE) setTab(opened);
  }
  const choose = (next: Tab) => {
    if (next !== "outputs") editor.togglePane(next, true);
    setTab(next);
  };
  const def = tab === "outputs" ? null : editor.registry.paneFor(tab);
  const Body = def?.component;
  const ready = !!controllerFor(editor);
  return (
    <main className="kc-panes">
      <div className="kc-tabs">
        <PaneTabs<Tab>
          value={tab}
          onChange={choose}
          tabs={[
            [CITATIONS_PANE, "Citations"],
            [CHECK_PANE, "Check"],
            ["outputs", "From Key"],
          ]}
        />
      </div>
      <section className="kc-pane" aria-label={def?.title ?? "From Key"}>
        {tab === "outputs" ? <Outputs onDisconnect={onDisconnect} /> : Body && ready ? <Body editor={editor} close={() => setTab(CITATIONS_PANE)} /> : null}
      </section>
    </main>
  );
}

/** Pairing: Key shows the same code and asks the person to allow Key Cite. */
function Connect({ onPaired }: { onPaired: (p: { token: string; workspaceId: string }) => void }) {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const connect = async () => {
    const next = pairCode();
    setCode(next);
    setProblem("");
    try {
      onPaired(await pair(next));
    } catch (e) {
      setProblem(String((e as Error)?.message ?? e));
    } finally {
      setCode("");
    }
  };
  return (
    <main className="kc-connect">
      <Icon name="cite" size={28} />
      <h1>Cite from Key</h1>
      <p>Insert citations from your Key library, keep the bibliography up to date and check your references, as in Key’s own documents.</p>
      {code ? (
        <div className="kc-code" role="status">
          <Waiting size={14} label="Waiting for Key" />
          <span>
            Key shows <strong>{code}</strong>. Allow Key Cite there.
          </span>
        </div>
      ) : (
        <button type="button" className="kc-primary" onClick={() => void connect()}>
          Connect to Key
        </button>
      )}
      {problem && <p className="kc-problem">{problem}</p>}
      <p className="kc-note">Key must be open, with the local API on (Settings › Local API).</p>
    </main>
  );
}

