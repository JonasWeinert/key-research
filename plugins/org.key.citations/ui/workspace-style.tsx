// Workspace Settings › Citations & export: the workspace's citation style, Key Settings' default
// or one of its own (the first section of the library's page; keys and BibTeX files' automatic
// exports follow).
import { useEffect, useState } from "react";
import { Group, Overridable, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { openKeySettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useWorkspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceSettings";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import CitationSettings from "./CitationSettings";

/** The workspace's citation style: Key Settings' default, or one of its own. */
export function WorkspaceCitationStyle({ invoke, workspaceId }: { invoke: Invoke; workspaceId: string }) {
  const ws = useWorkspaceSettings(invoke, workspaceId);
  const [title, setTitle] = useState<string>();
  const state = ws.state;
  const own = !!state && (state.own.citationStyle != null || state.own.citationLocale != null);
  useEffect(() => {
    if (!state || own) return;
    void libraryAction("library.cite.styles", { workspaceId })
      .then((l) => setTitle(l.styles.find((s) => s.id === state.app.citationStyle)?.title ?? state.app.citationStyle))
      .catch(() => setTitle(state.app.citationStyle));
  }, [invoke, workspaceId, state, own]);
  if (!state) return null;
  if (!own)
    return (
      <Group title="Citation style" footer="Citations, bibliographies and quotes in this workspace use Key Settings’ style unless it has its own.">
        <Row label="Style">
          <Overridable own={false} fallback={title ?? "…"} onOwn={() => void ws.patch({ citationStyle: state.app.citationStyle, citationLocale: state.app.citationLocale })} onReset={() => {}}>
            {null}
          </Overridable>
        </Row>
        <Row label="Default style for every workspace">
          <button className="kx-settings-link" onClick={() => openKeySettings("citations")}>
            Key Settings › Citations
          </button>
        </Row>
      </Group>
    );
  return (
    <>
      <CitationSettings
        invoke={invoke}
        workspaceId={workspaceId}
        style={state.effective.citationStyle}
        locale={state.effective.citationLocale}
        installed={false}
        title="Citation style for this workspace"
        footer="Citations, bibliographies and quotes in this workspace use this style instead of Key Settings’ default."
        onChange={(patch) => void ws.patch(patch)}
      />
      <Group>
        <Row label="Use Key Settings’ default instead">
          <button className="kx-settings-button" onClick={() => void ws.patch({ citationStyle: null, citationLocale: null })}>
            Use app default
          </button>
        </Row>
      </Group>
    </>
  );
}
