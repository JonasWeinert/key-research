// Key's confirmation sheet for a plugin's call the kernel wants the person to approve
// (plugins.md §2.7): a destructive action, a sealed OS service, or another `confirm` verdict
// Key asks for. The kernel decides and audits; this only asks, in a sheet the shell draws over
// the window (renderer/plugin-ui/ConfirmSheet.tsx, direction F), and answers with what the
// person chose. Nothing a plugin sends shapes the question: its name and the action's title
// come from its manifest and the catalogue, never from the call's parameters.
import type { Caller } from "../../shared/kernel";
import type { GateAnswer, GateAsk } from "./gate";

/** What the shell's sheet shows. */
export interface ConfirmRequest {
  id: number;
  pluginId: string;
  pluginName: string;
  action: string;
  /** The question, a sentence ending in "?". */
  title: string;
  /** What happens if the person allows it. */
  message: string;
  /** The workspace the call acts in, when it names one. */
  workspace?: string;
  /** The approve button's label. */
  confirm: string;
  /** The approve button is drawn as destructive. */
  destructive: boolean;
}

/** A window that can draw the sheet (a shell window's renderer). */
export interface SheetTarget {
  id: number;
  send(channel: string, request: ConfirmRequest): void;
  isDestroyed(): boolean;
  /** Called when the window goes away; returns its remover. */
  onGone(listener: () => void): () => void;
}

export interface ConfirmSheetDeps {
  target(): SheetTarget | undefined;
  pluginName(id: string): string;
  workspaceName(id: string): string;
  /** The catalogue's title for an action ("Delete source"), when it has one. */
  actionTitle(action: string, workspaceId?: string): Promise<string | undefined>;
}

const lower = (title: string) => (/^[A-Z][a-z]/.test(title) ? title[0].toLowerCase() + title.slice(1) : title);
/** "library.source.delete" → "library source delete", for an action the catalogue has no title for. */
const fallbackTitle = (action: string) => action.replace(/[._]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

/** The sheet's words for one question. */
export function confirmText(reason: string, pluginName: string, action: string, actionTitle: string | undefined, workspace: string | undefined): Omit<ConfirmRequest, "id" | "pluginId" | "pluginName" | "action"> {
  const what = lower(actionTitle ?? fallbackTitle(action));
  const place = workspace ? ` in “${workspace}”` : "";
  if (reason === "destructive")
    return {
      title: `Allow “${pluginName}” to ${what}?`,
      message: `${pluginName} wants to run “${actionTitle ?? action}”${place}. It changes or removes data in a way the plugin can’t take back. Key asks each time.`,
      workspace, confirm: "Allow", destructive: true,
    };
  if (reason === "person")
    return {
      title: `Allow “${pluginName}” to ${what}?`,
      message: `This is normally yours to do in Key${place}. It changes keys, access or settings that protect your data.`,
      workspace, confirm: "Allow", destructive: false,
    };
  if (reason === "sealed")
    return {
      title: `Allow “${pluginName}” to ${what}?`,
      message: `Key shows it for ${pluginName}, and the plugin gets only what you choose there.`,
      workspace, confirm: "Allow", destructive: false,
    };
  return {
    title: `Allow “${pluginName}” to ${what}?`,
    message: reason.endsWith(".") ? reason : `${reason}.`,
    workspace, confirm: "Allow", destructive: false,
  };
}

export class ConfirmSheet {
  private seq = 0;
  private waiting = new Map<number, { target: number; resolve(allowed: boolean): void }>();
  constructor(private readonly deps: ConfirmSheetDeps) {}

  /** The gate's question for every confirmation but a workspace's (that one is
   *  `workspaceSheet`'s). Without a window to draw in, the answer is no. */
  readonly ask: GateAsk = async ({ caller, action, reason, workspaceId }) => {
    if (caller.kind !== "plugin" || reason === "workspace") return null;
    const target = this.deps.target();
    if (!target || target.isDestroyed()) return null;
    const pluginName = this.deps.pluginName(caller.pluginId);
    const title = await this.deps.actionTitle(action, workspaceId).catch(() => undefined);
    const request: ConfirmRequest = {
      id: ++this.seq, pluginId: caller.pluginId, pluginName, action,
      ...confirmText(reason, pluginName, action, title, workspaceId ? this.deps.workspaceName(workspaceId) : undefined),
    };
    const allowed = await new Promise<boolean>((resolve) => {
      const stop = target.onGone(() => this.settle(request.id, target.id, false));
      this.waiting.set(request.id, { target: target.id, resolve: (value) => { stop(); resolve(value); } });
      target.send("plugin-ui:confirm", request);
    });
    return allowed ? "allow" : null;
  };

  /** The person's answer from the window that was asked (any other sender is ignored). */
  answer(sender: number, id: unknown, allowed: unknown): void {
    if (typeof id !== "number") return;
    this.settle(id, sender, allowed === true);
  }

  private settle(id: number, sender: number, allowed: boolean) {
    const waiting = this.waiting.get(id);
    if (!waiting || waiting.target !== sender) return;
    this.waiting.delete(id);
    waiting.resolve(allowed);
  }

  /** Questions still open (tests, and quitting answers them no). */
  pending = () => this.waiting.size;
  dismissAll(): void {
    for (const [id, waiting] of [...this.waiting]) this.settle(id, waiting.target, false);
  }
}

/** Both of Key's sheets behind one gate: a workspace's in the native question sheet, every
 *  other confirmation in Key's own. */
export function gateSheets(workspace: GateAsk, confirm: GateAsk): GateAsk {
  return (question: { caller: Caller; action: string; reason: string; workspaceId?: string }): Promise<GateAnswer> =>
    question.reason === "workspace" ? workspace(question) : confirm(question);
}
