// Key's confirmation sheet for a plugin's call the kernel wants the person to approve: a
// destructive action, a sealed OS service, or another confirmation Key asks for
// (main/kernel/confirm-sheet.ts). It hangs from the title bar and dims the whole window, like
// every sheet (direction F). The words come from main (the plugin's manifest name and the
// action catalogue's title), never from the plugin. Don't Allow is the default; Escape and a
// click outside decline.
import { useEffect, useState } from "react";
import { Button } from "@key/design-system";
import { GlobalDrawer } from "../GlobalDrawer";
import { Icon } from "../icons";

export interface ConfirmRequest {
  id: number;
  pluginId: string;
  pluginName: string;
  action: string;
  title: string;
  message: string;
  workspace?: string;
  confirm: string;
  destructive: boolean;
}

interface ConfirmBridge {
  onConfirm?(callback: (request: unknown) => void): () => void;
  answerConfirm?(id: number, allowed: boolean): void;
}
const bridge = (): ConfirmBridge | undefined => (window as unknown as { key?: { pluginUi?: ConfirmBridge } }).key?.pluginUi;

const isRequest = (r: unknown): r is ConfirmRequest => {
  const x = r as Partial<ConfirmRequest> | null;
  return !!x && typeof x.id === "number" && typeof x.title === "string" && typeof x.message === "string" && typeof x.pluginName === "string" && typeof x.action === "string";
};

/** The sheet's content (also the specimen's). */
export function ConfirmSheetBody({ request, onAnswer }: { request: ConfirmRequest; onAnswer(allowed: boolean): void }) {
  return (
    <div className="kx-confirm-sheet" data-modal-view="confirm" data-destructive={request.destructive || undefined}>
      <div className="kx-confirm-icon" aria-hidden="true">
        <Icon name={request.destructive ? "warning" : "puzzle"} size={26} />
      </div>
      <h2 id={`kx-confirm-${request.id}`}>{request.title}</h2>
      <p>{request.message}</p>
      <dl className="kx-confirm-facts">
        <div><dt>Plugin</dt><dd>{request.pluginName}</dd></div>
        {request.workspace && <div><dt>Workspace</dt><dd>{request.workspace}</dd></div>}
        <div><dt>Action</dt><dd><code>{request.action}</code></dd></div>
      </dl>
      <div className="kx-confirm-buttons">
        <Button type="button" variant="secondary" data-autofocus onClick={() => onAnswer(false)}>Don’t Allow</Button>
        <Button type="button" variant={request.destructive ? "danger" : "primary"} onClick={() => onAnswer(true)}>{request.confirm}</Button>
      </div>
    </div>
  );
}

/** Listens for main's questions and shows them one at a time. */
export function PluginConfirmHost() {
  const [queue, setQueue] = useState<ConfirmRequest[]>([]);
  useEffect(() => {
    const b = bridge();
    if (!b?.onConfirm) return;
    return b.onConfirm((raw) => { if (isRequest(raw)) setQueue((q) => [...q, raw]); });
  }, []);
  const request = queue[0];
  if (!request) return null;
  const answer = (allowed: boolean) => {
    bridge()?.answerConfirm?.(request.id, allowed);
    setQueue((q) => q.filter((r) => r.id !== request.id));
  };
  return (
    <GlobalDrawer presentation="sheet" label={request.title} onClose={() => answer(false)}>
      <ConfirmSheetBody key={request.id} request={request} onAnswer={answer} />
    </GlobalDrawer>
  );
}
