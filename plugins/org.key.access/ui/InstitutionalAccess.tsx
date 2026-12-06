// Settings › Library access: whether it is ready, the person's institution (for the publishers'
// institutional sign-in and the library's proxy) and the pause between fetches per publisher.
// Settings › Browser extension (BrowserExtension below): their browser with the Key extension,
// where Find PDF fetches what a library pays for.
// Every step is one of the plugin's typed actions (actions.ts): the host's for institutions and
// publishers (key-access, over key-scholar-access), main's for browsers and proxies
// (main/plugin.ts, main/access-route.ts, browser-bridge).
import { useEffect, useRef, useState } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { AppSettings } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { DEFAULT_ACCESS, type AccessInstitution, type AccessSetting, type PaceRange } from "../../../apps/key-office/apps/key/src/shared/access";
import { accessAction, type AccessStatus, type LibraryProxy } from "./actions";
import { FloatingButton } from "./FloatingButton";
import "./institutional-access.css";

/** Main's events about browsers and proxies (they changed: read them again). */
const api = () => (window as unknown as { key: { on(event: string, cb: (v: unknown) => void): () => void } }).key;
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

/** The institution's own mark (from the lookup), or a plain one when it has none or it fails. */
function InstitutionMark({ logo }: { logo?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [logo]);
  return (
    <span className="kx-access-mark" aria-hidden>
      {logo && !failed ? <img src={logo} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} /> : <Icon name="institution" size={14} />}
    </span>
  );
}

/** What both of the plugin's pages read: its status (asked again as browsers come and go), the
 *  last error, and the steps that change it. */
function useAccess(workspaceId: string) {
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [error, setError] = useState("");
  const [pairing, setPairing] = useState("");
  const loadStatus = () => accessAction("access.status.get", { workspaceId }).then(setStatus, () => undefined);
  useEffect(() => {
    const load = () => void loadStatus();
    load();
    const off = api().on("access-changed", load);
    // A browser's extension checks in every twenty seconds or so: its state is asked again.
    const timer = setInterval(load, 5000);
    return () => (off(), clearInterval(timer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
  const act = (step: () => Promise<unknown>): Promise<void> =>
    step()
      .then(() => (setError(""), void loadStatus()))
      .catch((e) => setError(message(e)));
  const connect = (id: string) => {
    if (!id) return;
    setPairing(id);
    void act(() => accessAction("browserBridge.pair", { browser: id })).finally(() => setTimeout(() => setPairing(""), 6000));
  };
  const paired = status?.browsers ?? [];
  return { status, error, setError, pairing, act, connect, paired, anyConnected: paired.some((b) => b.connected) };
}

/** A link to another page of Settings, at the end of a row. */
function PageLink({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button className="kx-settings-link" onClick={onClick}>
      {label}
      <Icon name="chevronRight" size={10} />
    </button>
  );
}

export function InstitutionalAccess({ workspaceId, settings, onSettings, onSection }: { workspaceId: string; settings: AppSettings; onSettings(patch: Partial<AppSettings>): void; onSection?(section: string): void }) {
  const access: AccessSetting = settings.access ?? DEFAULT_ACCESS;
  const change = (patch: Partial<AccessSetting>) => onSettings({ access: { ...access, ...patch } });
  const { status, error, setError, act, paired, anyConnected } = useAccess(workspaceId);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<AccessInstitution[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [platforms, setPlatforms] = useState<{ id: string; name: string }[]>([]);
  // The person's own library proxies, found in Zotero and its browser connector.
  const [proxies, setProxies] = useState<LibraryProxy[] | null>(null);
  const [checking, setChecking] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    void accessAction("access.platform.list", { workspaceId }).then((p) => setPlatforms(p?.platforms ?? []), () => undefined);
    const loadProxies = () => void accessAction("access.proxy.list", { workspaceId }).then((d) => setProxies(d?.proxies ?? []), () => undefined);
    loadProxies();
    return api().on("proxies-changed", loadProxies);
  }, [workspaceId]);
  // The institution lookup, as the person types.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 3) return setFound(null);
    const mine = ++latest.current;
    setSearching(true);
    const timer = setTimeout(
      () =>
        void accessAction("access.institution.list", { workspaceId, query: text.slice(0, 200) })
          .then(
            (r) => mine === latest.current && (setFound(r?.institutions ?? []), setError("")),
            (e) => mine === latest.current && (setFound([]), setError(message(e))),
          )
          .finally(() => mine === latest.current && setSearching(false)),
      350,
    );
    return () => clearTimeout(timer);
  }, [query]);

  const overrides = Object.entries(access.pace.publishers);
  const nameOf = (id: string) => platforms.find((p) => p.id === id)?.name ?? id;
  const addable = platforms.filter((p) => !(p.id in access.pace.publishers));
  const searchOpen = choosing || !access.institution;
  const connected = paired.filter((b) => b.connected);
  const ready = !!access.institution && anyConnected;
  const toExtension = onSection ? <PageLink label="Browser extension" onClick={() => onSection("extension")} /> : null;

  return (
    <>
      <Group title="Status" footer={error || undefined}>
        <Row
          label="Library access"
          detail={
            ready
              ? `Key can get articles through ${access.institution!.name}.`
              : !access.institution
                ? "Choose your institution below."
                : status?.bridge === false
                  ? "The browser bridge is turned off in Settings › Plugins."
                  : "Connect your browser with Key’s extension. Find PDF then fetches an article in your own browser, where you are signed in to your library."
          }
        >
          <span className="kx-settings-badge" data-tone={ready ? "ok" : undefined}>
            {ready ? "Ready" : "Not ready"}
          </span>
        </Row>
        <Row label="Institution" detail={access.institution?.name ?? "Not chosen."}>
          <span className="kx-settings-badge" data-tone={access.institution ? "ok" : undefined}>
            {access.institution ? "Chosen" : "Missing"}
          </span>
        </Row>
        <Row label="Library proxy" detail={proxies === null ? "Looking…" : proxies.length ? "Found in Zotero." : "None found in Zotero. Key then uses the publisher's institutional sign-in."}>
          {proxies !== null && (
            <span className="kx-settings-badge" data-tone={proxies.length ? "ok" : undefined}>
              {proxies.length ? "Found" : "None"}
            </span>
          )}
        </Row>
        <Row label="Browser extension" detail={connected.length ? `Connected in ${connected.map((b) => b.name).join(", ")}.` : paired.length ? "Not running, or its extension is off." : "No browser is connected."}>
          <span className="kx-settings-badge" data-tone={connected.length ? "ok" : undefined}>
            {connected.length ? "Connected" : "Not connected"}
          </span>
          {toExtension}
        </Row>
      </Group>

      <Group title="Your institution" help="access.what" footer="Key uses it to send articles through your library’s proxy or the publisher’s institutional sign-in. What opens still depends on what your library subscribes to.">
        {access.institution && !choosing ? (
          <div className="kx-settings-row kx-access-chosen">
            <InstitutionMark logo={access.institution.logo} />
            <div>
              <span>{access.institution.name}</span>
              <small>{access.institution.domain ?? access.institution.entityId}</small>
            </div>
            <div className="kx-settings-control">
              <button className="kx-settings-button" onClick={() => setChoosing(true)}>
                Change…
              </button>
              <button className="kx-settings-button" onClick={() => change({ institution: undefined })}>
                Remove
              </button>
            </div>
          </div>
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
        {searchOpen &&
          (found ?? []).slice(0, 8).map((institution) => (
            <button
              key={institution.entityId}
              className="kx-settings-row kx-access-result"
              onClick={() => (change({ institution: { entityId: institution.entityId, name: institution.name, ...(institution.domain ? { domain: institution.domain } : {}), ...(institution.logo ? { logo: institution.logo } : {}) } }), setChoosing(false), setQuery(""), setFound(null))}
            >
              <InstitutionMark logo={institution.logo} />
              <div>
                <span>{institution.name}</span>
                {institution.domain && <small>{institution.domain}</small>}
              </div>
            </button>
          ))}
        {searchOpen && query.trim().length >= 3 && !searching && found && !found.length && <Row label="No institution found" detail="Try its full name, or the name it uses to sign in." />}
        <Row
          label="Library proxies from Zotero"
          detail={
            proxies === null
              ? "Looking…"
              : proxies.length
                ? `${proxies.map((p) => `${p.name} (${p.hosts.length === 1 ? "1 site" : `${p.hosts.length} sites`})`).join(", ")}. Used first for the sites they cover.`
                : "None found. Key looks in Zotero and its browser connector by itself."
          }
        >
          <button
            className="kx-settings-button"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              void accessAction("access.proxy.import", { workspaceId, follow: true })
                .then((r) => r?.data?.proxies && setProxies(r.data.proxies), (e) => setError(message(e)))
                .finally(() => setChecking(false));
            }}
          >
            {checking ? "Checking…" : "Check Zotero again"}
          </button>
        </Row>
      </Group>

      <Group title="Pause between articles" footer="Fetching many articles from one publisher in quick succession can get your library’s access suspended for everyone. Key waits a random time within these limits between two articles from the same publisher, and leaves a publisher alone for a while after it refuses a request.">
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
        {anyConnected && (
          <Row label="Publishers left alone for now" detail="After a refusal, or a sign-in nobody answered.">
            <button className="kx-settings-button" onClick={() => void act(() => accessAction("access.publisher.retry", { workspaceId }))}>
              Ask again now
            </button>
          </Row>
        )}
      </Group>
    </>
  );
}

/** Settings › Browser extension: the person's browsers with Key’s extension (where Find PDF
 *  fetches what a library pays for), whether a browser downloads PDFs, and the floating button. */
export function BrowserExtension({ workspaceId, settings, onSettings, onSection }: { workspaceId: string; settings: AppSettings; onSettings(patch: Partial<AppSettings>): void; onSection?(section: string): void }) {
  const access: AccessSetting = settings.access ?? DEFAULT_ACCESS;
  const change = (patch: Partial<AccessSetting>) => onSettings({ access: { ...access, ...patch } });
  const { status, error, pairing, act, connect, paired, anyConnected } = useAccess(workspaceId);
  const [pick, setPick] = useState("");
  const others = (status?.installed ?? []).filter((i) => !paired.some((b) => b.id === i.id));
  const chosen = others.find((b) => b.id === pick) ?? others[0];
  return (
    <>
      {status?.bridge === false ? (
        <Group title="Browsers" footer="Some publishers, Elsevier among them, refuse Key’s own browser. Without the extension, a publisher’s page opens in Key, where only what is freely available or open on your network can be had.">
          <Row label="The browser bridge is turned off" detail="Turn it on in Settings › Plugins to connect your browser." />
        </Group>
      ) : (
      <Group
        title="Browsers"
        footer={
          error ||
          (status && !status.listening
            ? "Key could not open its local address for the extension. Another copy of Key may be running."
            : anyConnected
              ? "Find PDF opens the article in a background tab of this browser and closes it again. When the page needs you (a sign-in, a check, a click), Key tells you and takes you to that tab."
              : "Some publishers, Elsevier among them, refuse Key’s own browser. Without the extension, a publisher’s page opens in Key, where only what is freely available or open on your network can be had.")
        }
      >
        {paired.map((browser) => (
          <Row key={browser.id} label={browser.name} detail={browser.connected ? `Connected${browser.version ? ` · extension ${browser.version}` : ""}` : "Not running, or its extension is off. Open the browser, or connect it again."}>
            {!browser.connected && (
              <button className="kx-settings-button" disabled={!status?.listening || pairing === browser.id} onClick={() => connect(browser.id)}>
                Connect again…
              </button>
            )}
            <button className="kx-settings-button" onClick={() => void act(() => accessAction("browserBridge.unpair", { browser: browser.id }))}>
              Disconnect
            </button>
          </Row>
        ))}
        {paired
          .filter((browser) => browser.downloadsPdfs)
          .map((browser) => (
            <Row
              key={`${browser.id}-downloads`}
              label={`${browser.name} is set to download PDFs`}
              detail={`Every PDF Key fetches through it is also saved to your Downloads folder. To stop that, open ${browser.pdfSetting} in ${browser.name} and choose to open PDFs in the browser. Or leave it and clear those files yourself.`}
            >
              <button className="kx-settings-button" onClick={() => void navigator.clipboard.writeText(browser.pdfSetting ?? "")}>
                Copy address
              </button>
            </Row>
        ))}
        {!!others.length && (
          <Row
            label={paired.length ? "Connect another browser" : "Connect your browser"}
            detail={pairing ? "A page opened in the browser. Follow it there: it connects by itself." : "Opens a page in the browser that walks you through installing the extension, and connects it."}
          >
            {others.length > 1 && (
              <select className="kx-settings-select" aria-label="Browser to connect" value={chosen?.id ?? ""} onChange={(e) => setPick(e.target.value)}>
                {others.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <button className="kx-settings-button" disabled={!status?.listening || !chosen || !!pairing} onClick={() => chosen && connect(chosen.id)}>
              {chosen ? `Connect ${chosen.name}…` : "Connect…"}
            </button>
          </Row>
        )}
        {status && !paired.length && !others.length && <Row label="No supported browser found" detail="The extension works in Chrome, Edge, Brave, Arc, Vivaldi and Firefox." />}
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
      </Group>
      )}
      {status?.bridge !== false && <FloatingButton />}

      {onSection && (
        <Group>
          <Row label="Library access" detail="The extension downloads articles through your institution.">
            <PageLink label="Library access" onClick={() => onSection("access")} />
          </Row>
        </Group>
      )}
    </>
  );
}
