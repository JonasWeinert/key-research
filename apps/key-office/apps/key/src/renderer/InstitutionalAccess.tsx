// Settings › Web: institutional access. The person's institution (for the publishers'
// institutional sign-in and the library's proxy), their browser with the Key extension (where
// Find PDF fetches what Key cannot get itself), and the pause between fetches per publisher.
// The logic is the library host's
// (key-scholar-access) and the main process's (access-route.ts, browser-bridge).
import { useEffect, useRef, useState } from "react";
import { Group, Row } from "./Settings";
import type { AppSettings } from "./library-api";
import { DEFAULT_ACCESS, type AccessInstitution, type AccessSetting, type PaceRange } from "../shared/access";
import "./institutional-access.css";

interface AccessStatus {
  listening: boolean;
  available: boolean;
  browsers: { id: string; name: string; connected: boolean; version?: string }[];
  installed: { id: string; name: string }[];
}
type AccessApi = { access?(action: string, payload?: unknown): Promise<any>; on(event: string, cb: (v: unknown) => void): () => void };
const api = () => (window as unknown as { key: AccessApi }).key;
const message = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "");
const seconds = (range: PaceRange) => (range[0] === range[1] ? `${range[0]} seconds` : `${range[0]}–${range[1]} seconds`);

/** Two numbers, least and most seconds; committed when both make sense. */
function PaceFields({ label, value, onChange }: { label: string; value: PaceRange; onChange(next: PaceRange): void }) {
  const [draft, setDraft] = useState<[string, string]>([String(value[0]), String(value[1])]);
  useEffect(() => setDraft([String(value[0]), String(value[1])]), [value[0], value[1]]);
  const commit = () => {
    const min = Number(draft[0]);
    const max = Number(draft[1]);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return setDraft([String(value[0]), String(value[1])]);
    const least = Math.min(120, Math.max(0.5, min));
    const next: PaceRange = [least, Math.min(120, Math.max(least, max))];
    if (next[0] !== value[0] || next[1] !== value[1]) onChange(next);
    else setDraft([String(value[0]), String(value[1])]);
  };
  return (
    <span className="kx-access-pace">
      {([0, 1] as const).map((i) => (
        <input
          key={i}
          type="number"
          min={0.5}
          max={120}
          step={0.5}
          inputMode="decimal"
          aria-label={`${label}: ${i ? "at most" : "at least"} seconds`}
          value={draft[i]}
          onChange={(e) => setDraft(i ? [draft[0], e.target.value] : [e.target.value, draft[1]])}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      ))}
      <span aria-hidden>seconds</span>
    </span>
  );
}

export function InstitutionalAccess({ settings, onSettings }: { settings: AppSettings; onSettings(patch: Partial<AppSettings>): void }) {
  const access: AccessSetting = settings.access ?? DEFAULT_ACCESS;
  const change = (patch: Partial<AccessSetting>) => onSettings({ access: { ...access, ...patch } });
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<AccessInstitution[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [platforms, setPlatforms] = useState<{ id: string; name: string }[]>([]);
  const [pairing, setPairing] = useState("");
  const [extension, setExtension] = useState<{ browser: string; kind: string } | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const load = () => void api().access?.("status").then(setStatus, () => undefined);
    load();
    void api().access?.("platforms").then((p) => setPlatforms(p?.platforms ?? []), () => undefined);
    const off = api().on("access-changed", load);
    // A browser's extension checks in every twenty seconds or so: its state is asked again.
    const timer = setInterval(load, 5000);
    return () => (off(), clearInterval(timer));
  }, []);
  // The institution lookup, as the person types.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 3) return setFound(null);
    const mine = ++latest.current;
    setSearching(true);
    const timer = setTimeout(
      () =>
        void api()
          .access?.("institutions", text)
          .then(
            (r) => mine === latest.current && (setFound(r?.institutions ?? []), setError("")),
            (e) => mine === latest.current && (setFound([]), setError(message(e))),
          )
          .finally(() => mine === latest.current && setSearching(false)),
      350,
    );
    return () => clearTimeout(timer);
  }, [query]);

  const act = (action: string, payload?: unknown): Promise<void> =>
    (api().access?.(action, payload) ?? Promise.resolve())
      .then(() => (setError(""), void api().access?.("status").then(setStatus)))
      .catch((e) => setError(message(e)));
  const connect = (id: string) => {
    setPairing(id);
    void act("pair", id).finally(() => setTimeout(() => setPairing(""), 4000));
  };

  const paired = status?.browsers ?? [];
  const browsers = [...paired.map((b) => ({ ...b, paired: true })), ...(status?.installed ?? []).filter((i) => !paired.some((b) => b.id === i.id)).map((i) => ({ ...i, connected: false, paired: false, version: undefined }))];
  const anyConnected = paired.some((b) => b.connected);
  const overrides = Object.entries(access.pace.publishers);
  const nameOf = (id: string) => platforms.find((p) => p.id === id)?.name ?? id;
  const addable = platforms.filter((p) => !(p.id in access.pace.publishers));

  return (
    <>
      <Group
        title="Your institution"
        footer="Key uses it to send articles through your library’s proxy or the publisher’s institutional sign-in. What you can open still depends on what your library subscribes to."
      >
        {access.institution && !choosing ? (
          <Row label={access.institution.name} detail={access.institution.domain ?? access.institution.entityId}>
            <button className="kx-settings-button" onClick={() => setChoosing(true)}>
              Change…
            </button>
            <button className="kx-settings-button" onClick={() => change({ institution: undefined })}>
              Remove
            </button>
          </Row>
        ) : (
          <div className="kx-settings-row kx-access-search">
            <input type="search" autoFocus={choosing} aria-label="Find your institution" placeholder="University or institute…" value={query} onChange={(e) => setQuery(e.target.value)} />
            {choosing && (
              <button className="kx-settings-button" onClick={() => (setChoosing(false), setQuery(""))}>
                Cancel
              </button>
            )}
          </div>
        )}
        {(choosing || !access.institution) &&
          (found ?? []).slice(0, 8).map((institution) => (
            <button
              key={institution.entityId}
              className="kx-settings-row kx-access-result"
              onClick={() => (change({ institution: { entityId: institution.entityId, name: institution.name, ...(institution.domain ? { domain: institution.domain } : {}), ...(institution.logo ? { logo: institution.logo } : {}) } }), setChoosing(false), setQuery(""), setFound(null))}
            >
              <div>
                <span>{institution.name}</span>
                {institution.domain && <small>{institution.domain}</small>}
              </div>
            </button>
          ))}
        {(choosing || !access.institution) && query.trim().length >= 3 && !searching && found && !found.length && <Row label="No institution found" detail="Try its full name, or the name it uses to sign in." />}
      </Group>

      <Group
        title="PDFs through your browser"
        footer={
          error ||
          (status && !status.listening
            ? "Key could not open its local address for the extension. Another copy of Key may be running."
            : anyConnected
              ? "Find PDF fetches what it cannot get itself in a background tab of this browser, with your library sign-in, and closes the tab."
              : "Some publishers, Elsevier among them, refuse Key’s own browser. With the Key extension in your browser, Find PDF fetches those articles there, signed in as you are.")
        }
      >
        <Row label="Fetch PDFs through my browser" detail="When no open-access copy is found. Without a connected browser the publisher’s page opens in Key, as before.">
          <input type="checkbox" className="kx-switch" aria-label="Fetch PDFs through my browser" checked={access.browserRoute} onChange={(e) => change({ browserRoute: e.target.checked })} />
        </Row>
        {browsers.map((browser) => (
          <Row
            key={browser.id}
            label={browser.name}
            detail={
              browser.connected
                ? `Connected${browser.version ? ` · extension ${browser.version}` : ""}`
                : browser.paired
                  ? "Connected before, not running now. Open the browser, or connect it again."
                  : pairing === browser.id
                    ? "Opened a page in the browser. With the extension installed it connects by itself."
                    : "Not connected"
            }
          >
            {!browser.connected && (
              <button className="kx-settings-button" onClick={() => void act("extension", browser.id).then(() => setExtension({ browser: browser.name, kind: /firefox/i.test(browser.name) ? "firefox" : "chrome" }))}>
                Get the extension…
              </button>
            )}
            {!browser.connected && (
              <button className="kx-settings-button" disabled={!status?.listening || pairing === browser.id} onClick={() => connect(browser.id)}>
                {browser.paired ? "Connect again" : "Connect"}
              </button>
            )}
            {browser.paired && (
              <button className="kx-settings-button" onClick={() => void act("unpair", browser.id)}>
                Disconnect
              </button>
            )}
          </Row>
        ))}
        {status && !browsers.length && <Row label="No supported browser found" detail="The extension works in Chrome, Edge, Brave, Arc, Vivaldi and Firefox." />}
        {extension && (
          <div className="kx-settings-row kx-access-steps">
            <div>
              <span>Install the extension in {extension.browser}</span>
              {extension.kind === "firefox" ? (
                <ol>
                  <li>Finder shows the extension’s folder.</li>
                  <li>In Firefox, open about:debugging, choose This Firefox, then Load Temporary Add-on, and pick manifest.json in that folder.</li>
                  <li>Come back here and choose Connect.</li>
                </ol>
              ) : (
                <ol>
                  <li>Finder shows the extension’s folder.</li>
                  <li>In {extension.browser}, open the Extensions page, turn on Developer mode, choose Load unpacked, and pick that folder.</li>
                  <li>Come back here and choose Connect.</li>
                </ol>
              )}
              <small>The extension is not in the browsers’ stores yet, which is why it is installed by hand.</small>
            </div>
            <div className="kx-settings-control">
              <button className="kx-settings-button" onClick={() => setExtension(null)}>
                Done
              </button>
            </div>
          </div>
        )}
        {paired.length > 1 && (
          <Row label="Prefer" detail="The browser used when more than one is connected.">
            <select className="kx-settings-select" aria-label="Preferred browser" value={access.browser ?? ""} onChange={(e) => change({ browser: e.target.value || undefined })}>
              <option value="">Whichever is connected</option>
              {paired.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Row>
        )}
        {anyConnected && (
          <Row label="Publishers left alone for now" detail="After a publisher refuses a request, or asks you to sign in, Key waits before asking it again.">
            <button className="kx-settings-button" onClick={() => void act("retry")}>
              Ask again now
            </button>
          </Row>
        )}
      </Group>

      <Group title="Pause between articles" footer="Fetching many articles from one publisher in quick succession can get your library’s access suspended for everyone. Key waits a random time within these limits between two articles from the same publisher.">
        <Row label="Every publisher" detail={`Unless set below. ${seconds(DEFAULT_ACCESS.pace.default)} unless you change it.`}>
          <PaceFields label="Every publisher" value={access.pace.default} onChange={(next) => change({ pace: { ...access.pace, default: next } })} />
        </Row>
        {overrides.map(([id, range]) => (
          <Row key={id} label={nameOf(id)}>
            <PaceFields label={nameOf(id)} value={range} onChange={(next) => change({ pace: { ...access.pace, publishers: { ...access.pace.publishers, [id]: next } } })} />
            <button
              className="kx-settings-button"
              aria-label={`Use the general pause for ${nameOf(id)}`}
              onClick={() => change({ pace: { ...access.pace, publishers: Object.fromEntries(overrides.filter(([other]) => other !== id)) } })}
            >
              Remove
            </button>
          </Row>
        ))}
        {!!addable.length && (
          <Row label="Another publisher">
            <select
              className="kx-settings-select"
              aria-label="Set a pause for another publisher"
              value=""
              onChange={(e) => e.target.value && change({ pace: { ...access.pace, publishers: { ...access.pace.publishers, [e.target.value]: access.pace.default } } })}
            >
              <option value="">Choose…</option>
              {addable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Row>
        )}
      </Group>
    </>
  );
}
