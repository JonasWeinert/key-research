// org.key.ereader in Settings › This workspace › General: the folder Send to device copies books into
// (a Boox or Kindle sync folder), with Choose… and Forget. A host without the plugin's actions
// shows nothing.
import { useEffect, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { errorText, isMissingCommand, tidyPath } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { ereader } from "./api";
import { chooseDeviceFolder } from "./flows";

export function DeviceSettings({ workspaceId }: { workspaceId: string }) {
  const [folder, setFolder] = useState<string | null | undefined>(undefined);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    ereader
      .folder(workspaceId)
      .then((f) => current && setFolder(f))
      .catch((e) => current && (isMissingCommand(e) ? setMissing(true) : setError(errorText(e))));
    return () => {
      current = false;
    };
  }, [workspaceId]);
  if (missing || folder === undefined) return null;
  const act = async (work: () => Promise<string | null>) => {
    setError("");
    try {
      setFolder(await work());
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Group title="Send to device" footer="Send to device copies a source's PDF or EPUB into this folder. Choose a folder your e-reader syncs, such as a Dropbox or OneDrive folder on a Boox, or a Send to Kindle folder.">
      <Row label="Device folder" detail={<span title={folder ?? undefined}>{error || (folder ? tidyPath(folder) : "Not chosen.")}</span>} path={!!folder}>
        <button className="kx-settings-button" onClick={() => void act(async () => (await chooseDeviceFolder(workspaceId, folder)) ?? folder)}>
          {folder ? "Change…" : "Choose…"}
        </button>
        {folder && (
          <button className="kx-settings-button" onClick={() => void act(() => ereader.setFolder(workspaceId, null))}>
            Forget
          </button>
        )}
      </Row>
    </Group>
  );
}
