// On-device models (search, PDF layout): not shipped in the app, downloaded from Hugging Face
// when first needed and kept once per machine (the kernel's model store, key-models). Settings shows each
// with its source, licence and state; the status bar shows a download in progress.
import { useCallback, useEffect, useState } from "react";
import { Icon } from "./icons";
import "./models.css";
import { bridge } from "./library-api";
import { Group, Row } from "./Settings";
import { shellUi } from "./actions-shell";

/** The kernel's model store actions (key-actions `models.*`), in a workspace's host: any host
 *  answers for the whole Mac. */
function modelsAction<T = unknown>(name: "models.list" | "models.download" | "models.remove" | "models.import", workspaceId: string | undefined, params: Record<string, unknown> = {}): Promise<T> {
  return bridge().action(name, { workspaceId: workspaceId ?? "", ...params });
}

export interface ModelInfo {
  id: string;
  name: string;
  title: string;
  purpose: string;
  repo: string;
  revision: string;
  cardUrl: string;
  license: string;
  licenseUrl: string;
  upstream: string;
  size: number;
  state: "missing" | "downloading" | "ready" | "failed" | string;
  received: number;
  total: number;
  error?: string | null;
  retryAt?: number | null;
  path?: string | null;
  diskBytes: number;
  /** Where it was downloaded from, once it was. */
  source?: string | null;
  fromUpstream?: boolean;
}
export interface ModelsListing {
  root: string;
  autoDownload: boolean;
  ownSourcesOnly?: boolean;
  diskBytes: number;
  models: ModelInfo[];
}

export const megabytes = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6)).toLocaleString()} MB`);
const percent = (m: ModelInfo) => (m.total ? Math.min(100, Math.floor((m.received / m.total) * 100)) : 0);

function ModelState({ model, busy, onDownload, onRemove }: { model: ModelInfo; busy: boolean; onDownload: () => void; onRemove: () => void }) {
  if (model.state === "downloading")
    return (
      <span className="kx-models-progress" role="progressbar" aria-label={`${model.name} download`} aria-valuenow={percent(model)} aria-valuemin={0} aria-valuemax={100}>
        <span className="kx-meter" aria-hidden="true">
          <span style={{ width: `${percent(model)}%` }} />
        </span>
        <b>Downloading {percent(model)}%</b>
      </span>
    );
  if (model.state === "ready")
    return (
      <>
        <span className="kx-settings-ok">
          <Icon name="check" size={12} /> Ready
        </span>
        <button className="kx-settings-button" disabled={busy} onClick={onRemove}>
          Remove
        </button>
      </>
    );
  if (model.state === "failed")
    return (
      <>
        <span className="kx-models-failed">Failed</span>
        <button className="kx-settings-button" disabled={busy} onClick={onDownload}>
          Retry
        </button>
      </>
    );
  return (
    <>
      <span className="kx-settings-state">Not downloaded</span>
      <button className="kx-settings-button" disabled={busy} onClick={onDownload}>
        Download
      </button>
    </>
  );
}

/** Settings › Search & indexing: every model, the automatic-download switch, disk use and
 *  the air-gapped way in (a file downloaded by hand, checked against its hash). */
export function ModelsGroup({
  workspaceId,
  listing,
  autoDownload,
  onAutoDownload,
  ownSourcesOnly,
  onOwnSourcesOnly,
  accelerator,
  onChanged,
}: {
  workspaceId?: string;
  listing?: ModelsListing;
  autoDownload: boolean;
  onAutoDownload: (value: boolean) => void;
  /** Never fall back to a file's original source (Key's Hugging Face repositories only). */
  ownSourcesOnly?: boolean;
  onOwnSourcesOnly?: (value: boolean) => void;
  /** Where the search model runs (Metal, CPU…), once it has started. */
  accelerator?: string;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState("");
  const act = async (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    setMessage("");
    try {
      await work();
    } catch (e) {
      setMessage(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
    } finally {
      setBusy(undefined);
      onChanged();
    }
  };
  const addFromFile = () =>
    act("import", async () => {
      const path = await shellUi.choosePath({ mode: "open", title: "Add model from file", filterName: "Models", extensions: ["onnx", "gguf", "json"], allowFolders: true });
      if (!path) return;
      const result = await modelsAction<{ added: string[] }>("models.import", workspaceId, { path });
      const names = result.added.map((id) => listing?.models.find((m) => m.id === id)?.name ?? id);
      setMessage(`Added ${names.join(" and ")}.`);
    });
  const root = listing?.root ?? "";
  return (
    <Group
      title="On-device models"
      help="model.download"
      footer={
        message ||
        "Downloaded from Hugging Face once, when first needed, and checked against their published checksums. They run on this Mac; your sources and searches never leave it."
      }
    >
      {!listing && <Row label="Models" detail="Checking…" />}
      {listing?.models.map((model) => {
        const failed = model.state === "failed" && model.error;
        return (
          <div className="kx-settings-row kx-models-row" key={model.id} data-model={model.id} data-state={model.state}>
            <div>
              <span>{model.name}</span>
              <small>
                {model.purpose} {model.title}
                {model.id.startsWith("embeddinggemma") && accelerator && model.state === "ready" ? `, ${accelerator}` : ""} · {megabytes(model.size)}
              </small>
              <small className="kx-models-links">
                <a href={model.cardUrl} target="_blank" rel="noreferrer">
                  Source
                </a>
                <a href={model.upstream} target="_blank" rel="noreferrer">
                  Original model
                </a>
                <a href={model.licenseUrl} target="_blank" rel="noreferrer">
                  {model.license}
                </a>
              </small>
              {model.source && (
                <small className="kx-models-source" data-upstream={model.fromUpstream || undefined}>
                  Downloaded from {model.source}
                </small>
              )}
              {failed && <small className="kx-models-error">{model.error}</small>}
            </div>
            <div className="kx-settings-control">
              <ModelState
                model={model}
                busy={busy === model.id}
                onDownload={() => act(model.id, () => modelsAction("models.download", workspaceId, { id: model.id }))}
                onRemove={() => act(model.id, () => modelsAction("models.remove", workspaceId, { id: model.id }))}
              />
            </div>
          </div>
        );
      })}
      <Row label="Download automatically when needed" detail="Off: Key asks here first. Search by words and plain PDF text work without them.">
        <input type="checkbox" className="kx-switch" aria-label="Download models automatically when needed" checked={autoDownload} onChange={(e) => onAutoDownload(e.target.checked)} />
      </Row>
      {onOwnSourcesOnly && (
        <Row label="Download models only from Key’s own repositories" help="model.sources" detail="Off: when Key’s copy cannot be reached, a model’s file comes from its original publisher instead, checked against the same checksum.">
          <input type="checkbox" className="kx-switch" aria-label="Download models only from Key’s own repositories" checked={!!ownSourcesOnly} onChange={(e) => onOwnSourcesOnly(e.target.checked)} />
        </Row>
      )}
      <Row label="Disk use" path detail={listing ? `${megabytes(listing.diskBytes)} in ${root.replace(/^\/Users\/[^/]+/, "~")}` : ""}>
        <button className="kx-settings-button" disabled={busy === "import"} onClick={addFromFile}>
          Add model from file…
        </button>
        <button className="kx-settings-button" disabled={!root} onClick={() => void shellUi.revealPath(root)}>
          Show in Finder
        </button>
      </Row>
    </Group>
  );
}

/** Settings › Search & indexing's models group: fresh on open and after each action; the library
 *  status the page polls keeps progress moving. */
export function LocalModels({ workspaceId, statusModels, ...rest }: Omit<Parameters<typeof ModelsGroup>[0], "listing" | "onChanged"> & { statusModels?: ModelsListing }) {
  const [fetched, setFetched] = useState<ModelsListing>();
  const refresh = useCallback(() => {
    void modelsAction<ModelsListing>("models.list", workspaceId).then(setFetched).catch(() => {});
  }, [workspaceId]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (statusModels) setFetched(statusModels);
  }, [statusModels]);
  return <ModelsGroup workspaceId={workspaceId} listing={fetched} onChanged={refresh} {...rest} />;
}
