// Settings › Appearance (K10): light, dark or automatic as before, the theme from every theme
// plugin that is on (with previews of both appearances), the selected theme's modes (Key's
// Default and Dense), Key's accent and kind badges, and density. The kernel keeps the choice;
// main applies it to every window and the browser add-on at once (main/themes.ts).
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Group, Row, ThemePicker } from "../Settings";
import { bridge, type Theme } from "../library-api";
import { Icon } from "../icons";
import { FONT_ROLES, type ActiveTheme, type Badges, type Density, type FontOption, type FontRole, type ThemeChoice, type ThemeList, type ThemeModeEntry, type ThemeSwatch } from "../../shared/themes";
import "./appearance.css";

export interface ThemeApi {
  list(): Promise<ThemeList>;
  active(): Promise<ActiveTheme>;
  choose(choice: ThemeChoice): Promise<ActiveTheme>;
  onChange?(callback: (theme: unknown) => void): () => void;
}

const DENSITIES: [Density, string][] = [
  ["compact", "Compact"],
  ["regular", "Regular"],
  ["comfortable", "Comfortable"],
];

/** Key's own colours for the "Key" tile while the kernel has not answered (native.css). */
const KEY_PREVIEW: Record<"light" | "dark", ThemeSwatch> = {
  light: { window: "#ffffff", sidebar: "#ececee", raised: "#ffffff", text: "#1d1d1f", secondary: "#67676c", accent: "#3e7d2c", line: "rgb(0 0 0 / 0.08)" },
  dark: { window: "#1e1e20", sidebar: "#262628", raised: "#2a2a2d", text: "#f2f2f4", secondary: "#a1a1a8", accent: "#7fb85a", line: "rgb(255 255 255 / 0.08)" },
};

const BADGES: [Badges | null, string][] = [
  [null, "Automatic"],
  ["tinted", "Tinted"],
  ["filled", "Filled"],
];

const ROLE_LABELS: Record<FontRole, [string, string]> = {
  ui: ["Interface", "Menus, lists, buttons and every other control."],
  display: ["Titles", "View and page titles."],
  serif: ["Reading", "Reading mode and other serif text."],
  mono: ["Code", "Code, keys, identifiers and query text."],
};

/** One role's font: the theme's own, a font package's, or one installed on this Mac. */
function FontRow({ role, value, options, onChoose }: { role: FontRole; value: string | undefined; options: FontOption[]; onChoose: (family: string | null) => void }) {
  const [label, detail] = ROLE_LABELS[role];
  const fit = options.filter((o) => o.roles.includes(role) && !o.problem);
  const packages = fit.filter((o) => o.plugin);
  const system = fit.filter((o) => !o.plugin);
  const chosen = options.find((o) => o.family === value);
  return (
    <Row label={label} detail={chosen?.plugin ? `${detail} From ${chosen.pluginName ?? chosen.plugin}, ${chosen.license}.` : detail}>
      <select className="kx-settings-select" aria-label={`${label} font`} value={value ?? ""} onChange={(e) => onChoose(e.target.value || null)}>
        <option value="">Theme’s font</option>
        {value && !chosen && <option value={value}>{value} (not available)</option>}
        {packages.length > 0 && (
          <optgroup label="Font packages">
            {packages.map((o) => <option key={o.family} value={o.family}>{o.family}</option>)}
          </optgroup>
        )}
        {system.length > 0 && (
          <optgroup label="Installed on this Mac">
            {system.map((o) => <option key={o.family} value={o.family}>{o.family}</option>)}
          </optgroup>
        )}
      </select>
    </Row>
  );
}

/** A miniature window in one appearance: sidebar, title, two lines and the accent. Colours
 *  are the theme's data, passed as custom properties. */
function Mini({ swatch }: { swatch?: ThemeSwatch }) {
  const s = swatch ?? KEY_PREVIEW.light;
  const vars = { "--p-window": s.window, "--p-sidebar": s.sidebar, "--p-raised": s.raised, "--p-text": s.text, "--p-secondary": s.secondary, "--p-accent": s.accent, "--p-line": s.line } as CSSProperties;
  return (
    <span className="kx-appearance-mini" style={vars} aria-hidden>
      <span className="kx-appearance-mini-sidebar">
        <i />
        <i />
        <i />
      </span>
      <span className="kx-appearance-mini-main">
        <b>Aa</b>
        <i />
        <i />
        <em />
      </span>
    </span>
  );
}

function ThemeTile({ title, detail, preview, selected, problem, onChoose }: { title: string; detail: string; preview: Partial<Record<"light" | "dark", ThemeSwatch>>; selected: boolean; problem?: string | null; onChoose: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="kx-appearance-tile" disabled={!!problem} title={problem ?? detail} onClick={onChoose}>
      <span className="kx-appearance-preview">
        <Mini swatch={preview.light} />
        <Mini swatch={preview.dark ?? preview.light} />
      </span>
      <span className="kx-appearance-name">{title}</span>
      <small>{problem ?? detail}</small>
    </button>
  );
}

export default function AppearanceSettings({ api = (window as unknown as { key?: { theme?: ThemeApi } }).key?.theme }: { api?: ThemeApi }) {
  const [mode, setMode] = useState<Theme>("system");
  const [list, setList] = useState<ThemeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (!api) return;
    void api.list().then(setList, (e: Error) => setError(e.message));
  }, [api]);
  useEffect(() => {
    void bridge()?.appSettings?.().then(({ settings }) => setMode(settings.theme), () => {});
    refresh();
    return api?.onChange?.(() => refresh());
  }, [api, refresh]);
  const choose = (choice: ThemeChoice) => {
    if (!api) return;
    setError(null);
    // Shown at once; the kernel's answer (or refusal) follows.
    setList((l) =>
      l
        ? {
            ...l,
            ...(choice.theme !== undefined ? { active: choice.theme, mode: undefined } : {}),
            ...(choice.mode !== undefined ? { mode: choice.mode ?? undefined } : {}),
            ...(choice.accent !== undefined ? { accent: choice.accent } : {}),
            ...(choice.badges !== undefined ? { badges: choice.badges } : {}),
            ...(choice.density ? { density: choice.density } : {}),
            ...(choice.fonts ? { fontChoice: Object.fromEntries(Object.entries({ ...l.fontChoice, ...choice.fonts }).filter(([, v]) => v)) as ThemeList["fontChoice"] } : {}),
          }
        : l,
    );
    void api.choose(choice).then(refresh, (e: Error) => {
      setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      refresh();
    });
  };
  const setAppearance = (theme: Theme) => {
    setMode(theme);
    void bridge()?.setAppSettings?.({ theme });
  };
  const themes = list?.themes ?? [];
  const active = list?.active ?? null;
  const keyModes = list?.key?.modes ?? [];
  const keyPreview = keyModes.find((m) => m.id === (active === null ? list?.mode : "default"))?.preview ?? keyModes[0]?.preview ?? KEY_PREVIEW;
  const modes: ThemeModeEntry[] = active === null ? keyModes : themes.find((t) => t.id === active)?.modes ?? [];
  const currentMode = list?.mode ?? modes[0]?.id;
  const accents = list?.key?.accents ?? [];
  const accent = list?.accent ?? "green";
  return (
    <>
      <Group title="Light and dark" intro="settings.general.appearance">
        <div className="kx-settings-row kx-settings-row-wide">
          <ThemePicker value={mode} onChange={setAppearance} />
        </div>
      </Group>
      <Group title="Theme" footer="Themes change Key’s colours, type and controls. PDFs, highlights, your note and canvas colours and exports keep their own.">
        <div className="kx-settings-row kx-settings-row-wide">
          <div className="kx-appearance-themes" role="radiogroup" aria-label="Theme">
            <ThemeTile title="Key" detail="Built in" preview={keyPreview} selected={active === null} onChoose={() => choose({ theme: null })} />
            {themes.map((t) => (
              <ThemeTile key={t.id} title={t.title} detail={t.fonts.length ? `Set in ${t.fonts.join(", ")}` : t.appearances.length > 1 ? "Light and dark" : t.appearances[0] === "dark" ? "Dark only" : "Light only"} preview={t.preview} selected={active === t.id} problem={t.problem} onChoose={() => choose({ theme: t.id })} />
            ))}
          </div>
        </div>
        {error && (
          <div className="kx-settings-row kx-appearance-notice" role="alert">
            <Icon name="warning" size={14} />
            <span>{error}</span>
          </div>
        )}
        {list?.refused.map((r) => (
          <div key={r.file} className="kx-settings-row kx-appearance-notice">
            <Icon name="warning" size={14} />
            <span>
              <strong>{r.file}</strong> was not loaded: {r.reason.replace(/^contributes\.themes\[\d+\]\.?/, "")}
            </span>
          </div>
        ))}
        {list?.unavailable && (
          <div className="kx-settings-row kx-appearance-notice">
            <Icon name="warning" size={14} />
            <span>Key’s kernel is not running, so themes can’t be changed right now.</span>
          </div>
        )}
      </Group>
      {modes.length > 1 && (
        <Group title="Mode" footer="Density still applies on top of the mode.">
          <div className="kx-settings-row kx-settings-row-wide">
            <div className="kx-appearance-themes kx-appearance-modes" role="radiogroup" aria-label="Mode">
              {modes.map((m) => (
                <ThemeTile key={m.id} title={m.name} detail={m.description} preview={m.preview} selected={currentMode === m.id} onChoose={() => choose({ mode: m.id })} />
              ))}
            </div>
          </div>
        </Group>
      )}
      {active === null && accents.length > 0 && (
        <Group title="Colour">
          <Row label="Accent" detail={accents.find((a) => a.id === accent)?.name}>
            <div className="kx-appearance-accents" role="radiogroup" aria-label="Accent">
              {accents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={accent === a.id}
                  aria-label={a.name}
                  title={a.name}
                  className="kx-appearance-accent"
                  style={{ "--p-light": a.light, "--p-dark": a.dark } as CSSProperties}
                  onClick={() => choose({ accent: a.id })}
                />
              ))}
            </div>
          </Row>
          <Row label="Kind badges" detail="Automatic follows the mode: tinted in Default, filled in Dense.">
            <div className="kx-segmented kx-appearance-density" role="radiogroup" aria-label="Kind badges">
              {BADGES.map(([id, label]) => (
                <button key={label} type="button" role="radio" aria-checked={(list?.badges ?? null) === id} aria-pressed={(list?.badges ?? null) === id} onClick={() => choose({ badges: id })}>
                  {label}
                </button>
              ))}
            </div>
          </Row>
        </Group>
      )}
      <Group title="Fonts" footer="Fonts come from font packages of plugins that are on, or from fonts installed on this Mac. Key never downloads a font.">
        {FONT_ROLES.map((role) => (
          <FontRow key={role} role={role} value={list?.fontChoice?.[role]} options={list?.fontOptions ?? []} onChoose={(family) => choose({ fonts: { [role]: family } })} />
        ))}
      </Group>
      <Group title="Density">
        <Row label="Rows and controls" detail="Compact fits more in lists and the sidebar; Comfortable gives each row more room.">
          <div className="kx-segmented kx-appearance-density" role="radiogroup" aria-label="Density">
            {DENSITIES.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={(list?.density ?? "regular") === id} aria-pressed={(list?.density ?? "regular") === id} onClick={() => choose({ density: id })}>
                {label}
              </button>
            ))}
          </div>
        </Row>
      </Group>
    </>
  );
}
