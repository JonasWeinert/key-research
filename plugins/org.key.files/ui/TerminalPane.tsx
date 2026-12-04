import { useEffect, useMemo, useRef, useState } from "react";
import { Toolbar } from "@key/design-system";
import { FileBanner } from "./FileBanner";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { registerSurfaceCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import { TerminalController, type TerminalTarget } from "./terminal-controller";
import { terminalTheme } from "./terminal-theme";
import "@xterm/xterm/css/xterm.css";
import "./files.css";
export default function TerminalPane({ workspaceId, session, folderId, dir, ownsSession, title = "Terminal", onClose }: TerminalTarget & { workspaceId: string; title?: string; onClose?(): void }) {
  const mount = useRef<HTMLDivElement>(null), [exit, setExit] = useState<number | null>(null), [error, setError] = useState(""), [dropped, setDropped] = useState(0);
  const controller = useMemo(() => new TerminalController(workspaceId, { session, folderId, dir, ownsSession }), [workspaceId, session, folderId, dir, ownsSession]);
  useEffect(() => {
    if (!mount.current) return;
    const element = mount.current, terminal = new Terminal({ theme: terminalTheme(element), fontFamily: getComputedStyle(element).getPropertyValue("--kx-font-mono").trim() || undefined, fontSize: 13, scrollback: 5000, allowProposedApi: false }), fit = new FitAddon();
    const fail = (error: unknown) => setError(String(error).replace(/^Error: /, ""));
    terminal.loadAddon(fit); terminal.loadAddon(new WebLinksAddon((event, url) => { event.preventDefault(); if (/^https?:\/\//i.test(url)) window.open(url, "_blank", "noopener"); })); terminal.open(element);
    setExit(null); setError(""); setDropped(0);
    const disconnect = controller.connect({ data: bytes => terminal.write(bytes), status: poll => { setExit(poll.exitCode); if (poll.dropped) setDropped(value => value + poll.dropped); }, error: fail });
    const resize = () => { if (element.clientWidth && element.clientHeight) { fit.fit(); void controller.resize(terminal.cols, terminal.rows).catch(fail); } };
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    const theme = new MutationObserver(() => { terminal.options.theme = terminalTheme(element); }); theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    const scheme = matchMedia("(prefers-color-scheme: dark)"), recolor = () => { terminal.options.theme = terminalTheme(element); }; scheme.addEventListener("change", recolor);
    const input = terminal.onData(text => { void controller.input(text).catch(fail); });
    const off = registerSurfaceCommands("terminal", element, [{ id: "terminal.clear", title: "Clear terminal", category: "Terminal", keys: { mac: ["Mod+Alt+k"], windows: ["Ctrl+Shift+l"], linux: ["Ctrl+Shift+l"] }, allowInInput: true, run: () => terminal.clear() }]);
    // Keep ordinary key chords available to the shell; registry capture owns app commands.
    return () => { off(); input.dispose(); observer.disconnect(); theme.disconnect(); scheme.removeEventListener("change", recolor); disconnect(); terminal.dispose(); };
  }, [controller]);
  return <section className="kx-terminal" aria-label={title}>
    <Toolbar className="kx-file-toolbar" leading={<strong>{title}</strong>} trailing={<><span role="status">{exit === null ? "Running" : `Exited with status ${exit}`}</span>{onClose && <button onClick={onClose} aria-label="Close terminal">Close</button>}</>} />
    <div className="kx-terminal-mount" ref={mount}/>{dropped > 0 && <p className="kx-file-status">{dropped.toLocaleString()} bytes of older output omitted</p>}{error && <FileBanner>{error}</FileBanner>}
  </section>;
}
