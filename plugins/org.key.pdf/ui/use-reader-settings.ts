// The reader's app-wide preferences (Settings › General › Reading), kept live: a change made in
// Settings reaches every open reader.
import { useEffect, useState } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { DEFAULT_READER, sanitizeReader, type ReaderSettings } from "../../../apps/key-office/apps/key/src/shared/reader-settings";

export function useReaderSettings(): ReaderSettings {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER);
  useEffect(() => {
    let live = true, changed = false;
    const off = bridge().on("reader-settings-changed", value => { changed = true; setSettings(sanitizeReader(value)); });
    void bridge().appSettings().then(value => { if (live && !changed) setSettings(sanitizeReader(value.settings.reader)); }).catch(() => {});
    return () => { live = false; off(); };
  }, []);
  return settings;
}
