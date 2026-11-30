// The browser add-on's declared contributions (plugins.md §5): panel sections, page actions
// (panel, pill, context menu), Save-card fields. They travel as data; the add-on draws them
// with its fixed component kit and never evaluates anything. Clicking runs the plugin's action
// here in Key. The page capabilities it may use are a fixed set, granted per plugin and per
// site: declared in the manifest, then allowed by the person on first use (asked in Key, not
// in the browser), decided by the kernel (`browser.decide`) and enforced in Key and in the add-on.
import type { ActionReply } from "../../shared/actions";
import type { Caller, Verdict } from "../../shared/kernel";

/** The fixed page-capability set the add-on implements for plugins. */
export const PAGE_CAPABILITIES = ["readSelection", "readMetadata", "insertAtCursor", "clip", "readCaptions"] as const;
export type PageCapability = (typeof PAGE_CAPABILITIES)[number];

export interface BrowserManifest {
  id: string;
  name: string;
  contributes?: { browser?: {
    pageActions?: { id: string; title: string; placement: string; action: string; matches: string[]; capabilities?: string[]; icon?: string | null }[];
    panelSections?: { id: string; title: string; matches: string[]; render: string }[];
    saveFields?: { id: string; label: string; input: string; options?: { value: string; label: string }[]; placeholder?: string | null; matches: string[]; action: string }[];
  } };
}

export interface ContributionDeps {
  /** Manifests of the plugins that are on (WASM host, JS workers). */
  manifests(): Promise<BrowserManifest[]>;
  kernel: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
  gate: { reply(caller: Caller, action: string, params: Record<string, unknown>, options?: { gesture?: boolean; workspaceId?: string }): Promise<ActionReply> };
  /** Asks the person in Key whether a plugin may act on a site. */
  confirm(plugin: string, site: string, capabilities: string[]): Promise<boolean>;
}

export function urlMatches(pattern: string, url: string): boolean {
  const parts = pattern.split("*");
  if (parts.length === 1) return pattern === url;
  const first = parts[0], last = parts[parts.length - 1];
  if (url.length < first.length + last.length || !url.startsWith(first) || !url.endsWith(last)) return false;
  let rest = url.slice(first.length, url.length - last.length);
  for (const part of parts.slice(1, -1)) {
    const at = rest.indexOf(part);
    if (at < 0) return false;
    rest = rest.slice(at + part.length);
  }
  return true;
}

const KIT = new Set(["Stack", "Section", "Divider", "Text", "Markdown", "Badge", "Button", "List", "ListRow", "EmptyState", "Progress", "Spinner", "Icon"]);
const MAX_NODES = 400, MAX_DEPTH = 12, MAX_TEXT = 4000;

/** A plugin's kit tree reduced to the components and plain props the add-on draws. */
export function sanitizeKit(node: unknown, depth = 0, budget = { nodes: MAX_NODES }): Record<string, unknown> | null {
  if (!node || typeof node !== "object" || depth > MAX_DEPTH || budget.nodes-- <= 0) return null;
  const n = node as { component?: unknown; props?: unknown; children?: unknown };
  if (typeof n.component !== "string" || !KIT.has(n.component)) return null;
  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries((n.props ?? {}) as Record<string, unknown>)) {
    if (typeof value === "string") props[key] = value.slice(0, MAX_TEXT);
    else if (typeof value === "number" || typeof value === "boolean") props[key] = value;
    else if (key === "action" && value && typeof value === "object" && typeof (value as { name?: unknown }).name === "string") props.action = { name: (value as { name: string }).name };
  }
  const children = Array.isArray(n.children) ? n.children.map((c) => sanitizeKit(c, depth + 1, budget)).filter(Boolean) : [];
  return { component: n.component, props, ...(children.length ? { children } : {}) };
}

export interface ContributeInput {
  phase: "grant" | "run";
  pluginId: string;
  kind: "pageAction" | "panelSection" | "saveField";
  id: string;
  url: string;
  results?: Partial<Record<PageCapability, unknown>>;
  value?: unknown;
  sourceId?: string;
  workspaceId?: string;
}

const site = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : undefined; } catch { return undefined; } };

export class BrowserContributions {
  constructor(private readonly deps: ContributionDeps) {}

  /** What the add-on shows on a page: every plugin's matching contributions, as data. */
  async list(url: string): Promise<{ plugins: unknown[] }> {
    if (!site(url)) return { plugins: [] };
    const plugins = [];
    for (const m of await this.deps.manifests()) {
      const b = m.contributes?.browser;
      if (!b) continue;
      const pageActions = (b.pageActions ?? []).filter((a) => a.matches.some((p) => urlMatches(p, url))).map((a) => ({ id: a.id, title: a.title, placement: a.placement, icon: a.icon ?? null, capabilities: (a.capabilities ?? []).filter((c) => (PAGE_CAPABILITIES as readonly string[]).includes(c)) }));
      const panelSections = (b.panelSections ?? []).filter((s) => s.matches.some((p) => urlMatches(p, url))).map((s) => ({ id: s.id, title: s.title }));
      const saveFields = (b.saveFields ?? []).filter((f) => f.matches.some((p) => urlMatches(p, url))).map((f) => ({ id: f.id, label: f.label, input: f.input, options: f.options ?? [], placeholder: f.placeholder ?? null }));
      if (pageActions.length || panelSections.length || saveFields.length) plugins.push({ id: m.id, name: m.name, pageActions, panelSections, saveFields });
    }
    return { plugins };
  }

  private async decide(pluginId: string, capability: string, url: string, confirmed = false): Promise<Verdict> {
    return this.deps.kernel.invoke<Verdict>("browser.decide", { pluginId, capability, url, confirmed });
  }

  /** `grant`: which capabilities the contribution may use on this page (asking the person once
   *  per site). `run`: the plugin's action with the results of granted capabilities only. */
  async contribute(input: ContributeInput): Promise<unknown> {
    const origin = site(input.url);
    if (!origin) throw Error("Plugins act on web pages only");
    const manifest = (await this.deps.manifests()).find((m) => m.id === input.pluginId);
    const b = manifest?.contributes?.browser;
    if (!manifest || !b) throw Error("That plugin is not turned on");
    const item = input.kind === "pageAction" ? b.pageActions?.find((a) => a.id === input.id)
      : input.kind === "panelSection" ? b.panelSections?.find((s) => s.id === input.id)
      : b.saveFields?.find((f) => f.id === input.id);
    if (!item || !item.matches.some((p) => urlMatches(p, input.url))) throw Error("That plugin offers nothing for this page");
    const wanted = input.kind === "pageAction" ? ((item as { capabilities?: string[] }).capabilities ?? []) : input.kind === "panelSection" ? ["readSelection"] : [];
    const declared = wanted.filter((c) => (PAGE_CAPABILITIES as readonly string[]).includes(c));
    if (input.phase === "grant") {
      const verdicts = await Promise.all(declared.map(async (c) => [c, await this.decide(input.pluginId, c, input.url)] as const));
      const ask = verdicts.filter(([, v]) => v.verdict === "confirm").map(([c]) => c);
      if (ask.length && input.kind === "pageAction") {
        if (!(await this.deps.confirm(manifest.name, origin, ask))) return { capabilities: verdicts.filter(([, v]) => v.verdict === "allow").map(([c]) => c), declined: true };
        for (const c of ask) await this.decide(input.pluginId, c, input.url, true);
        return { capabilities: declared.filter((c) => !verdicts.some(([d, v]) => d === c && v.verdict === "refuse")) };
      }
      return { capabilities: verdicts.filter(([, v]) => v.verdict === "allow").map(([c]) => c) };
    }
    // Key enforces again what the add-on sent: only granted capabilities' results reach the plugin.
    const params: Record<string, unknown> = { url: input.url };
    for (const [capability, result] of Object.entries(input.results ?? {})) {
      if (!declared.includes(capability) || capability === "insertAtCursor" || capability === "clip") continue;
      if ((await this.decide(input.pluginId, capability, input.url)).verdict !== "allow") continue;
      params[capability === "readSelection" ? "selection" : capability === "readMetadata" ? "metadata" : "captions"] = result;
    }
    if (input.kind === "saveField") Object.assign(params, { value: input.value ?? null, sourceId: input.sourceId ?? null });
    const action = input.kind === "panelSection" ? (item as { render: string }).render : (item as { action: string }).action;
    const reply = await this.deps.gate.reply({ kind: "main" }, action, params, { gesture: true, ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}) });
    if (!reply.ok) throw Error(reply.error.message);
    if (input.kind === "panelSection") return { tree: sanitizeKit(reply.result) };
    const result = reply.result as Record<string, unknown> | null;
    const allowed = async (c: string) => declared.includes(c) && (await this.decide(input.pluginId, c, input.url)).verdict === "allow";
    // What the add-on may do with the answer: insert text at the caret, capture the page.
    return {
      result,
      ...(typeof result?.insert === "string" && (await allowed("insertAtCursor")) ? { insert: result.insert.slice(0, 100_000) } : {}),
      ...(result?.capture === true && (await allowed("clip")) ? { capture: true } : {}),
    };
  }
}

const PHRASES: Record<string, string> = { readSelection: "read the text you select", readMetadata: "read the page’s title and citation details", insertAtCursor: "insert text where you type", clip: "save the page to Key", readCaptions: "read a video’s captions" };
/** "read the text you select and insert text where you type". */
export function capabilityPhrase(capabilities: string[]): string {
  const list = capabilities.map((c) => PHRASES[c] ?? c);
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "act";
}

/** The bridge's two calls, backed by the service. */
export function contributionsApi(service: BrowserContributions) {
  return { contributions: (url: string) => service.list(url), contribute: (input: ContributeInput) => service.contribute(input) };
}
