// The browser extension's floating button settings, mirrored in Settings › Library access. They
// are the extension's own settings: read and written through the browser bridge's typed actions
// (`browserBridge.pill.get` / `.set`), which keep one copy that every connected browser takes,
// and that a change made in the extension's options updates. The bridge checks each site
// (org.key.browser-bridge/main/pill-settings.ts): one it drops is not a site.
import { useEffect, useState, type KeyboardEvent } from "react";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { accessAction, type PillSettings } from "./actions";

const CATEGORIES: [keyof PillSettings["categories"], string][] = [
  ["academic", "Academic articles"],
  ["preprint", "Preprints"],
  ["book", "Books"],
  ["video", "Videos"],
  ["news", "News"],
  ["editors", "Editors"],
];
const api = () => (window as unknown as { key: { on(channel: string, listener: () => void): () => void } }).key;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

function SiteList({ id, label, detail, sites, onChange }: { id: "allow" | "block"; label: string; detail: string; sites: string[]; onChange(next: string[], added?: string): void }) {
  const [draft, setDraft] = useState("");
  const commit = () => {
    const value = draft.replace(/,$/, "").trim();
    if (!value) return;
    setDraft("");
    onChange([...sites, value], value);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" || e.key === ",") (e.preventDefault(), commit());
    else if (e.key === "Backspace" && !draft && sites.length) onChange(sites.slice(0, -1));
  };
  return (
    <Row label={label} detail={detail}>
      <div className="kx-chips kx-access-sites" role="group" aria-label={label}>
        {sites.map((site) => (
          <span key={site} className="kx-chip">
            <span>{site}</span>
            <button type="button" aria-label={`Remove ${site}`} onClick={() => onChange(sites.filter((s) => s !== site))}>
              <Icon name="close" size={9} />
            </button>
          </span>
        ))}
        <input
          className="kx-chip-input"
          type="text"
          spellCheck={false}
          aria-label={id === "allow" ? "Add a site to always show on" : "Add a site to never show on"}
          placeholder="Add a site"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={key}
          onBlur={commit}
        />
      </div>
    </Row>
  );
}

/** The "Floating button" group: shown while the browser bridge is on. */
export function FloatingButton() {
  const [pill, setPill] = useState<PillSettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const load = () => void accessAction("browserBridge.pill.get", {}).then((state) => setPill(state?.settings ?? null), () => undefined);
    load();
    // A browser that changed them tells the bridge, which says "access-changed".
    return api().on("access-changed", load);
  }, []);
  if (!pill) return null;

  const save = (next: PillSettings, added?: string) => {
    setPill(next);
    void accessAction("browserBridge.pill.set", { settings: next }).then(
      (state) => {
        const saved = state?.settings ?? next;
        setPill(saved);
        // The bridge drops what is not a site (pill-settings.ts `sitePattern`).
        const kept = added && [...saved.allow, ...saved.block].some((s) => s === added.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""));
        setError(added && !kept ? `“${added}” is not a site. Use a domain such as nature.com or *.ac.uk.` : "");
      },
      (e) => setError(message(e)),
    );
  };
  const off = !pill.enabled;
  return (
    <Group title="Floating button" footer={error || "The Key browser extension’s floating button on pages it recognises. These are the extension’s own settings: a change here reaches every connected browser, and one made in a browser shows here."}>
      <Row label="Show the floating button" detail="Off hides it everywhere. The panel still works from the toolbar.">
        <input type="checkbox" role="switch" className="kx-switch" aria-label="Show the floating button" checked={pill.enabled} onChange={(e) => save({ ...pill, enabled: e.target.checked })} />
      </Row>
      <Row label="Show it on" detail="Pages Key recognises, by kind.">
        <div className="kx-access-categories">
          {CATEGORIES.map(([id, label]) => (
            <label key={id}>
              <input type="checkbox" disabled={off} checked={pill.categories[id]} onChange={(e) => save({ ...pill, categories: { ...pill.categories, [id]: e.target.checked } })} />
              {label}
            </label>
          ))}
        </div>
      </Row>
      <SiteList id="allow" label="Always show on" detail="Sites such as nature.com, *.ac.uk or example.org/journals." sites={pill.allow} onChange={(allow, added) => save({ ...pill, allow }, added)} />
      <SiteList id="block" label="Never show on" detail="The button never shows on these sites, whatever is set above. “Hide on this site” adds a site here." sites={pill.block} onChange={(block, added) => save({ ...pill, block }, added)} />
    </Group>
  );
}
