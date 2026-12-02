// The dev harness: Key's tokens and design system, key-office-host over its dev WebSocket, a deck
// (?path=…, a picked file, or new) and the editor. Harness-only controls sit in a thin bar on
// top; everything below it is the real PptxEditor. `window.__kpxEditor` is its controller.
import "@key/native.css";
import "@key/design-system/styles.css";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { EngineClient } from "@key/office-kit/engine/client";
import { WebSocketTransport } from "@key/office-kit/engine/transport-ws";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { PptxEditor, type PptxOpen } from "../src/PptxEditor";
import type { PptxController } from "../src/state/controller";
import "../../office-kit/dev/harness.css";

type Theme = "system" | "light" | "dark";
const params = new URLSearchParams(location.search);

async function connect(): Promise<{ client: EngineClient; detail?: string } | { error: string }> {
  try {
    const status = (await (await fetch("/__kdx/host")).json()) as { ws: string | null; binary: string | null; error?: string };
    const url = params.get("ws") ?? status.ws;
    if (!url) return { error: status.error ?? "no key-office-host" };
    for (let attempt = 0; ; attempt++) {
      try {
        return { client: new EngineClient(await WebSocketTransport.connect(url, 2000)), detail: status.binary ?? url };
      } catch (e) {
        if (attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  } catch (e) {
    return { error: `host unreachable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function Harness() {
  const [conn, setConn] = useState<{ client: EngineClient; detail?: string } | { error: string } | null>(null);
  const [open, setOpen] = useState<PptxOpen>(() => (params.get("path") ? { path: params.get("path")! } : { new: true }));
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("kdx-theme") as Theme) || "system");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => void connect().then(setConn), []);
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
      openLink: (href) => window.open(href, "_blank", "noopener"),
      notify: (message, kind) => {
        console[kind === "error" ? "error" : "info"]("[notify]", message);
        setNotice(message);
        setTimeout(() => setNotice(null), 3500);
      },
      onStatus: ({ dirty, title }) => (document.title = `${dirty ? "• " : ""}${title} — Key PPTX`),
    }),
    [],
  );

  if (!conn) return <div className="kdx-harness-wait">Connecting to key-office-host…</div>;
  if ("error" in conn) return <div className="kdx-harness-wait">{`The PPTX harness needs key-office-host (${conn.error}).`}</div>;
  return (
    <div className="kdx-harness key-shell">
      <header className="kdx-harness-bar">
        <span className="kdx-harness-badge" data-kind="host" title={conn.detail}>
          key-office-host
        </span>
        <label className="kdx-harness-button">
          Open…
          <input type="file" accept=".pptx,.potx,.ppsx,.pptm,.ppt" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.arrayBuffer().then((b) => setOpen({ bytes: new Uint8Array(b), name: f.name }));
          }} />
        </label>
        <form
          className="kdx-harness-path"
          onSubmit={(e) => {
            e.preventDefault();
            const path = new FormData(e.currentTarget).get("path");
            if (typeof path === "string" && path.trim()) setOpen({ path: path.trim() });
          }}
        >
          <input name="path" placeholder="/path/to/deck.pptx" defaultValue={params.get("path") ?? ""} spellCheck={false} />
        </form>
        <button className="kdx-harness-button" onClick={() => setOpen({ new: true })}>
          New
        </button>
        <span className="kdx-harness-flex" />
        <div className="kdx-harness-seg" role="radiogroup" aria-label="Theme">
          {(["system", "light", "dark"] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} onClick={() => setTheme(t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </header>
      <main className="kdx-harness-editor">
        <PptxEditor
          client={conn.client}
          host={host}
          open={open}
          tiles={params.get("tiles") === "image" ? "image" : "canvas"}
          onReady={(e) => ((window as unknown as { __kpxEditor: PptxController }).__kpxEditor = e)}
          onError={(m) => setNotice(m)}
        />
      </main>
      {notice && <div className="kdx-harness-notice">{notice}</div>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
