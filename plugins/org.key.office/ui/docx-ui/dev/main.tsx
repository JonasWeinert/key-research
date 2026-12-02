// The dev harness: Key's tokens and design system, a host (real over --dev-ws, or the mock),
// a document (?path=…, a picked file, or new) and the editor. Harness-only controls sit in a
// thin bar on top; everything below it is the real DocxEditor.
import "@key/native.css";
import "@key/design-system/styles.css";
import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { canvasOf } from "@key/office-kit/canvas";
import { perf } from "@key/office-kit/canvas/perf";
import { DocxEditor, type DocxOpen } from "../src/DocxEditor";
import { EngineClient, type Transport } from "@key/office-kit/engine/client";
import { WebSocketTransport } from "@key/office-kit/engine/transport-ws";
import type { CitationProvider, HostIntegration } from "@key/office-kit/host/integration";
import type { EditorController } from "../src/state/editor";
import { MockHost } from "./mock-host";
import "../../office-kit/dev/harness.css";

type Theme = "system" | "light" | "dark";
const params = new URLSearchParams(location.search);

// The citations team's fake provider, when their branch is merged.
const citationModules = import.meta.glob<{ devCitationProvider?: () => CitationProvider }>("../src/citations/dev-provider.ts*");

async function connect(): Promise<{ transport: Transport; label: string; detail?: string }> {
  if (params.get("mock") !== "1") {
    try {
      const status = (await (await fetch("/__kdx/host")).json()) as { ws: string | null; binary: string | null; error?: string };
      const url = params.get("ws") ?? status.ws;
      if (url) {
        // The host may still be starting: retry for a few seconds.
        for (let attempt = 0; ; attempt++) {
          try {
            const t = await WebSocketTransport.connect(url, 2000);
            return { transport: t, label: "host", detail: status.binary ?? url };
          } catch (e) {
            if (attempt >= 10) throw e;
            await new Promise((r) => setTimeout(r, 400));
          }
        }
      }
      return { transport: new MockHost(), label: "mock", detail: status.error };
    } catch (e) {
      return { transport: new MockHost(), label: "mock", detail: `host unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  return { transport: new MockHost(), label: "mock" };
}

function Harness() {
  const [conn, setConn] = useState<{ client: EngineClient; label: string; detail?: string } | null>(null);
  const [open, setOpen] = useState<DocxOpen>(() => (params.get("path") ? { path: params.get("path")! } : params.get("new") === "1" ? { new: true } : conn?.label === "mock" ? { path: "Sample.docx" } : { new: true }));
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("kdx-theme") as Theme) || "system");
  const [editor, setEditor] = useState<EditorController | null>(null);
  const [citations, setCitations] = useState<CitationProvider | undefined>();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void connect().then(({ transport, label, detail }) => {
      setConn({ client: new EngineClient(transport), label, detail });
      if (label === "mock" && !params.get("path") && params.get("new") !== "1") setOpen({ path: "Sample.docx" });
    });
    const load = Object.values(citationModules)[0];
    if (load) void load().then((m) => setCitations(m.devCitationProvider?.()));
  }, []);

  useEffect(() => {
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("kdx-theme", theme);
    } catch {
      /* private mode */
    }
  }, [theme]);

  const host = useMemo<HostIntegration>(
    () => ({
      author: "Dev Harness",
      citations,
      openLink: (href) => window.open(href, "_blank", "noopener"),
      notify: (message, kind) => {
        console[kind === "error" ? "error" : "info"]("[notify]", message);
        setNotice(message);
        setTimeout(() => setNotice(null), 3500);
      },
      onStatus: ({ dirty, title }) => (document.title = `${dirty ? "• " : ""}${title} — Key DOCX`),
    }),
    [citations],
  );

  const pick = useCallback(async (file: File) => {
    setOpen({ bytes: new Uint8Array(await file.arrayBuffer()), name: file.name });
  }, []);

  if (!conn) return <div className="kdx-harness-wait">Connecting to key-office-host…</div>;
  return (
    <div className="kdx-harness key-shell">
      <header className="kdx-harness-bar">
        <span className="kdx-harness-badge" data-kind={conn.label} title={conn.detail}>
          {conn.label === "host" ? "key-office-host" : "mock host"}
        </span>
        <label className="kdx-harness-button">
          Open…
          <input type="file" accept=".docx,.dotx,.doc,.odt,.rtf,.md,.txt" hidden onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
        </label>
        <form
          className="kdx-harness-path"
          onSubmit={(e) => {
            e.preventDefault();
            const path = new FormData(e.currentTarget).get("path");
            if (typeof path === "string" && path.trim()) setOpen({ path: path.trim() });
          }}
        >
          <input name="path" placeholder="/path/to/file.docx" defaultValue={params.get("path") ?? ""} spellCheck={false} />
        </form>
        <button className="kdx-harness-button" onClick={() => setOpen({ new: true })}>
          New
        </button>
        <span className="kdx-harness-sep" />
        {editor && <ViewControls editor={editor} />}
        <span className="kdx-harness-flex" />
        {editor && <PerfHud editor={editor} />}
        <div className="kdx-harness-seg" role="radiogroup" aria-label="Theme">
          {(["system", "light", "dark"] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} onClick={() => setTheme(t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </header>
      <main className="kdx-harness-editor">
        <DocxEditor client={conn.client} host={host} open={open} tiles={params.get("tiles") === "canvas" ? "canvas" : "image"} onReady={(e) => {
            setEditor(e);
            (window as unknown as { __kdxEditor: EditorController }).__kdxEditor = e;
          }} onError={(m) => setNotice(m)} />
      </main>
      {notice && <div className="kdx-harness-notice">{notice}</div>}
    </div>
  );
}

/** Zoom and view buttons until the ribbon and status bar land. */
function ViewControls({ editor }: { editor: EditorController }) {
  const run = (id: string, p?: unknown) => () => void editor.run(id, p).then(() => editor.focus()).catch((e) => console.warn(e));
  return (
    <>
      <button className="kdx-harness-button" onClick={run("view.zoomOut")} title="Zoom Out">
        −
      </button>
      <button className="kdx-harness-button" onClick={run("view.zoom", { value: 100 })}>
        100 %
      </button>
      <button className="kdx-harness-button" onClick={run("view.zoomIn")} title="Zoom In">
        +
      </button>
      <button className="kdx-harness-button" onClick={run("view.pageWidth")}>
        Page Width
      </button>
      <button className="kdx-harness-button" onClick={run("view.onePage")}>
        One Page
      </button>
      <button className="kdx-harness-button" onClick={run("view.multiplePages")}>
        Multiple
      </button>
      <button className="kdx-harness-button" onClick={run("view.sideToSide")}>
        Side to Side
      </button>
      <button className="kdx-harness-button" onClick={run("view.ruler")}>
        Ruler
      </button>
    </>
  );
}

const LOREM = "Snappy editors keep the caret glued to the keyboard while pages render behind it. ";

/** Keystroke → caret / tile latency, and benchmarks that type through the real input path. */
function PerfHud({ editor }: { editor: EditorController }) {
  const [summary, setSummary] = useState(perf.summary());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setSummary(perf.summary()), 500);
    return () => clearInterval(t);
  }, []);
  const fmt = (s: { p50: number; p95: number; count: number }) => (s.count ? `${s.p50.toFixed(1)} / ${s.p95.toFixed(1)}` : "–");
  const typeBench = async () => {
    const view = canvasOf(editor);
    if (!view) return;
    setBusy(true);
    perf.reset();
    editor.focus();
    const text = LOREM.repeat(3);
    for (const ch of text) {
      view.sink.typeText(ch);
      await new Promise((r) => setTimeout(r, 35));
    }
    setBusy(false);
    setSummary(perf.summary());
    console.table(perf.summary());
  };
  const longDoc = async () => {
    const view = canvasOf(editor);
    if (!view) return;
    setBusy(true);
    const text = Array.from({ length: 400 }, (_, i) => `${i + 1}. ${LOREM.repeat(4)}`).join("\n") + "\n";
    const html = text.split("\n").map((p) => `<p>${p}</p>`).join("");
    const r = await editor.client.run("input.paste", { doc: editor.state.doc, text, html }).catch(() => null);
    if (r) editor.apply(r.patch);
    setBusy(false);
  };
  return (
    <span className="kdx-harness-perf" title="p50 / p95 ms over the last keystrokes (window.__kdxPerf)">
      <span>RTT {fmt(summary.roundTrip)}</span>
      <span>caret {fmt(summary.caret)}</span>
      <span>tiles {fmt(summary.tiles)}</span>
      <span>frame {fmt(summary.frame)}</span>
      <button className="kdx-harness-button" disabled={busy} onClick={() => void typeBench()}>
        Type test
      </button>
      <button className="kdx-harness-button" disabled={busy} onClick={() => void longDoc()} title="Appends 400 paragraphs at the caret">
        +400 ¶
      </button>
    </span>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
