import { useEffect, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import type { AppSettings } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { hintText } from "../../../apps/key-office/apps/key/src/renderer/help-content";

const bridge = () => (window as unknown as { key: { clearBrowsingData?(): Promise<void> } }).key;

const BROWSERS: Array<[NonNullable<AppSettings["signInBrowser"]>, string]> = [
  ["default", "Automatic (default browser)"],
  ["chrome", "Google Chrome"],
  ["edge", "Microsoft Edge"],
  ["brave", "Brave"],
  ["arc", "Arc"],
  ["vivaldi", "Vivaldi"],
  ["firefox", "Firefox"],
  ["safari", "Safari"],
];

/** Sign-ins: the browser a linked project's sign-in is copied from (main/browser/sign-in.ts). */
function SignInSettings({ settings, onSettings }: { settings: AppSettings; onSettings(patch: Partial<AppSettings>): void }) {
  return (
    <Group title="Sign-in" help="settings.web.signin">
      <Row label="Linked projects sign in with" detail={hintText("settings.web.signin-browser")}>
        <select
          className="kx-settings-select"
          aria-label="Linked projects sign in with"
          value={settings.signInBrowser ?? "default"}
          onChange={(e) => onSettings({ signInBrowser: e.target.value as AppSettings["signInBrowser"] })}
        >
          {BROWSERS.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Row>
    </Group>
  );
}

/** The in-app browser keeps one profile (logins, cookies, cache) for as long as it can; this
 * is the only way to wipe it. A second press confirms. */
export default function BrowserSettings({ settings, onSettings }: { settings?: AppSettings; onSettings?(patch: Partial<AppSettings>): void }) {
  const [state, setState] = useState<"idle" | "confirm" | "clearing" | "done">("idle");
  const [error, setError] = useState("");
  useEffect(() => {
    if (state !== "confirm" && state !== "done") return;
    const timer = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(timer);
  }, [state]);
  const press = () => {
    if (state !== "confirm") return setState("confirm");
    setState("clearing");
    setError("");
    void bridge()
      .clearBrowsingData?.()
      .then(() => setState("done"))
      .catch((e) => {
        setError(String(e));
        setState("idle");
      });
  };
  return (
    <>
    <Group title="Browser" intro="settings.web.browser" footer={error || undefined}>
      <Row label="Browsing data" detail="Cookies, sign-ins, cached pages and downloaded PDFs. Clearing signs you out of every site in Key’s browser.">
        <button className="kx-settings-button" disabled={state === "clearing"} onClick={press}>
          {state === "confirm" ? "Clear everything" : state === "clearing" ? "Clearing…" : state === "done" ? "Cleared" : "Clear browsing data…"}
        </button>
      </Row>
    </Group>
    {settings && onSettings && <SignInSettings settings={settings} onSettings={onSettings} />}
    </>
  );
}
