// One mounted plugin surface: the shell asks main to mount a plugin component, receives its
// tree patches, validates the whole tree after each one and draws it with KitView. The window
// never talks to the plugin's worker; main relays both ways.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState } from "@key/design-system";
import { applyPatches } from "@key/plugin-ui/diff";
import type { Json, Node } from "@key/plugin-ui/kit";
import type { Patch } from "@key/plugin-ui/protocol";
import { KitView, type KitHost } from "./KitView";
import { validateTree } from "./validate";

/** What main sends a window about its surfaces (main/plugin-runtime/runtime.ts). */
export type SurfaceMessage =
  | { t: "patch"; surface: string; patches: Patch[] }
  | { t: "error"; surface: string; message: string }
  | { t: "state"; surface: string; state: "starting" | "running" | "restarting" | "stopped"; message?: string }
  | { t: "value"; surface: string; value: unknown; done: boolean };

export interface PluginUiBridge {
  plugins(): Promise<unknown>;
  mount(surface: string, pluginId: string, render: string, props: unknown): void;
  update(surface: string, props: unknown): void;
  unmount(surface: string): void;
  event(surface: string, handler: string, args: unknown[]): void;
  action(surface: string, name: string, params: unknown): Promise<{ ok: boolean; error?: { message: string } }>;
  menu(pluginId: string, name: string, params: unknown): Promise<{ ok: boolean; result?: unknown; error?: { message: string } }>;
  restart(pluginId: string): void;
  /** A plugin's settings: read them, or save these values. */
  settings(pluginId: string, values?: unknown): Promise<unknown>;
  asset(pluginId: string, path: string): Promise<string | null>;
  webview(op: "show" | "move" | "close", id: string, payload?: unknown): void;
  onMessage(callback: (message: unknown) => void): () => void;
}
export const pluginUiBridge = (): PluginUiBridge | undefined => (window as unknown as { key?: { pluginUi?: PluginUiBridge } }).key?.pluginUi;

// One listener for the window; surfaces register by id.
const listeners = new Map<string, (message: SurfaceMessage) => void>();
let subscribed = false;
function listen(surface: string, listener: (message: SurfaceMessage) => void) {
  const bridge = pluginUiBridge();
  if (bridge && !subscribed) {
    subscribed = true;
    bridge.onMessage((raw) => {
      const message = raw as SurfaceMessage;
      if (message && typeof message === "object" && typeof message.surface === "string") listeners.get(message.surface)?.(message);
    });
  }
  listeners.set(surface, listener);
  return () => void listeners.delete(surface);
}

let surfaceSeq = 0;

export interface SurfaceProps {
  pluginId: string;
  pluginName: string;
  render: string;
  /** JSON the plugin component receives as props (the shell's context for it). */
  props: Json;
  /** Reads an item's title for ItemRow. */
  item?: KitHost["item"];
  /** Reads an item's thumbnail for `Image.src: "item:…"`. */
  itemImage?: KitHost["itemImage"];
  /** A value the plugin committed (`useCommitValue`: a column type's editor). */
  onValue?(value: unknown, done: boolean): void;
  /** Fills the space (a view or panel) rather than sizing to content (a section). */
  fill?: boolean;
}

type Status = { state: "starting" | "running" | "restarting" | "stopped"; message?: string };

export function PluginSurface({ pluginId, pluginName, render, props, item, itemImage, onValue, fill }: SurfaceProps) {
  const bridge = pluginUiBridge();
  const surface = useMemo(() => `${pluginId}/${render}/${++surfaceSeq}`, [pluginId, render]);
  const [tree, setTree] = useState<Node | null>(null);
  const [status, setStatus] = useState<Status>({ state: "starting" });
  const [refused, setRefused] = useState<string | null>(null);
  const current = useRef<Node | null>(null);
  const propsJson = JSON.stringify(props);
  const valueSink = useRef(onValue);
  valueSink.current = onValue;

  useEffect(() => {
    if (!bridge) return;
    current.current = null;
    const stop = listen(surface, (message) => {
      if (message.t === "state") {
        setStatus({ state: message.state, message: message.message });
        if (message.state === "restarting") { current.current = null; setTree(null); }
      } else if (message.t === "value") {
        valueSink.current?.(message.value, message.done);
      } else if (message.t === "error") {
        console.warn(`[plugin ${pluginId}] ${message.message}`);
      } else if (message.t === "patch") {
        let next: Node | null;
        try {
          next = applyPatches(current.current, message.patches);
        } catch (error) {
          setRefused(`a malformed update (${(error as Error).message})`);
          return;
        }
        const problem = validateTree(next);
        if (problem) {
          console.warn(`[plugin ${pluginId}] tree refused: ${problem}`);
          setRefused(problem);
          return;
        }
        current.current = next;
        setRefused(null);
        setTree(next);
      }
    });
    bridge.mount(surface, pluginId, render, JSON.parse(propsJson));
    return () => {
      stop();
      bridge.unmount(surface);
    };
    // Props changes are updates, not remounts (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, surface, pluginId, render]);

  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    bridge?.update(surface, JSON.parse(propsJson));
  }, [bridge, surface, propsJson]);

  const host = useMemo<KitHost>(() => ({
    dispatch: (handler, args) => bridge?.event(surface, handler, args),
    action: (name, params) => void bridge?.action(surface, name, params).then((reply) => { if (!reply.ok) console.warn(`[plugin ${pluginId}] ${name}: ${reply.error?.message}`); }),
    asset: (path) => bridge?.asset(pluginId, path) ?? Promise.resolve(null),
    item: item ?? (() => Promise.resolve(null)),
    itemImage,
  }), [bridge, surface, pluginId, item, itemImage]);

  if (!bridge) return null;
  if (status.state === "stopped")
    return (
      <div className="kx-kit-surface key-ui-root" data-fill={fill || undefined} data-state="stopped">
        <EmptyState title={`${pluginName} stopped`} action={<Button type="button" density="compact" onClick={() => bridge.restart(pluginId)}>Restart</Button>}>
          {status.message ?? "It stopped responding."}
        </EmptyState>
      </div>
    );
  if (refused)
    return (
      <div className="kx-kit-surface key-ui-root" data-fill={fill || undefined} data-state="refused">
        <EmptyState title={`${pluginName} can’t be shown`}>{`Key refused what it drew: ${refused}.`}</EmptyState>
      </div>
    );
  return (
    <div className="kx-kit-surface key-ui-root" data-fill={fill || undefined} data-state={status.state} aria-busy={!tree || undefined} data-plugin={pluginId}>
      <KitView tree={tree} host={host} />
    </div>
  );
}

/** A plugin webview inside a shell frame: main places a sandboxed view over this box. */
export function PluginWebview({ pluginId, entry }: { pluginId: string; entry: string }) {
  const bridge = pluginUiBridge();
  const box = useRef<HTMLDivElement>(null);
  const id = useMemo(() => `${pluginId}/webview/${++surfaceSeq}`, [pluginId]);
  useEffect(() => {
    const element = box.current;
    if (!bridge || !element) return;
    const bounds = () => { const r = element.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
    const style = getComputedStyle(document.documentElement);
    const tokens: Record<string, string> = {};
    for (const sheet of [...document.styleSheets]) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of [...rules]) if (rule instanceof CSSStyleRule && rule.selectorText === ":root") for (const name of [...rule.style]) if (name.startsWith("--kx-")) tokens[name] = style.getPropertyValue(name).trim();
    }
    bridge.webview("show", id, { pluginId, entry, bounds: bounds(), tokens });
    const observer = new ResizeObserver(() => bridge.webview("move", id, { bounds: bounds() }));
    observer.observe(element);
    return () => { observer.disconnect(); bridge.webview("close", id); };
  }, [bridge, id, pluginId, entry]);
  return <div ref={box} className="kx-kit-webview" />;
}
