import { useEffect, useState } from "react";
import { bridge } from "../library-api";
import { sanitizeKeyboard, type KeyboardSettings } from "../../shared/keyboard-settings";
/** Native readers share the shell's app preference, including changes in other windows. */
export function useKeyboardPreferences() {
  const [settings, setSettings] = useState<KeyboardSettings>({ keymap: {}, vim: false });
  useEffect(() => {
    let live = true, changed = false;
    const off = bridge().on("keyboard-settings-changed", value => { changed = true; setSettings(sanitizeKeyboard(value)); });
    void bridge().appSettings().then(value => { if (live && !changed) setSettings(sanitizeKeyboard(value.settings.keyboard)); }).catch(() => {});
    return () => { live = false; off(); };
  }, []);
  return settings;
}
