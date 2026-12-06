import { citationHostSetting } from "./citation-deep-links";
// App-wide preferences (appearance, whether onboarding is done) and the facts the
// Settings page shows about this install. Workspace and AI settings live elsewhere.
import { app, nativeTheme } from 'electron'
import { DEFAULT_KEYBOARD, sanitizeKeyboard, type KeyboardSettings } from '../shared/keyboard-settings'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isTestRun } from './app-notices'
import { DEFAULT_SPELLING, sanitizeSpelling, type SpellingSetting } from '../shared/spelling'
import { DEFAULT_ACCESS, sanitizeAccess, type AccessSetting } from '../shared/access'
import { DEFAULT_READER, sanitizeReader, type ReaderSettings } from '../shared/reader-settings'
export type { AccessInstitution, AccessSetting, PaceRange } from '../shared/access'

/** Set by whoever launched the app (a smoke opting in to downloads); wins over the setting. */
const launchedAutoDownload = process.env.KEY_MODELS_AUTO_DOWNLOAD
/** The machine-wide models folder every library host shares (key-models in the host). */
export const modelDir = () => process.env.KEY_MODEL_DIR ?? join(app.getPath('appData'), 'Key', 'models')

export type Theme = 'system' | 'light' | 'dark'
export interface AppSettings {
  /** Portable command overrides and the optional Vim navigation layer. */
  keyboard?: KeyboardSettings
  theme: Theme
  onboarded: boolean
  /** Run the layout model when analysing PDFs (better reading order, tables, headings). */
  layoutModel: boolean
  /** Download on-device models from Hugging Face by themselves when first needed. */
  modelsAutoDownload: boolean
  /** Download models only from Key's own repositories, never from a file's original source. */
  modelsOwnSourcesOnly: boolean
  /** Keep the imported Zotero library in step with Zotero (off: import once). */
  zoteroSync: boolean
  /** Look sources up in OpenAlex when they arrive with a DOI, and refresh counts when viewed. */
  openalex: boolean
  /** Sent with OpenAlex requests (their polite pool); empty uses the app's own address. */
  openalexMailto: string
  /** Only in settings files from before the secret store (moved there on load; always blank now). */
  openalexApiKey: string
  /** Web search providers by id (see main/web-search): turned off, or given an API key. */
  webProviders: Record<string, WebProviderSetting>
  /** A work added from another source's context (its references, a citation card): ask which
   *  collections, put it in the origin source's collections, or in the library only. */
  addFromSource: 'ask' | 'origin' | 'library'
  /** Find PDF (open-access copies) for references as they are added. Off by default. */
  findPdfOnAdd: boolean
  /** The CSL style (bundled or installed id) and locale citations and bibliographies use. */
  citationStyle: string
  citationLocale: string
  /** Empty follows the shared citation-site configuration. */
  citationHost?: string
  /** What Key shows when it opens: the workspaces window, last time's windows, or the last workspace. */
  openAtLaunch: OpenAtLaunch
  /** Where a new tab opens: right after the active tab, or at the end of its group. */
  newTabPosition: 'next' | 'end'
  /** S2: where links followed from each link context open (renderer/link-contexts.ts): in the
   *  tab, in a new tab, or beside. A context not named keeps its default. */
  linkPlacement: Record<string, 'here' | 'tab' | 'split'>
  /** S6: Key's icon in the menu bar (notification area elsewhere); Key keeps running there when
   *  its windows close, and on Windows and Linux minimised windows wait there. */
  menuBarExtra: boolean
  /** Which sources open in reading mode: the view last used for each kind (off by default). */
  readingMode: ReadingModeSetting
  /** The PDF reader: citation cards, link marks and the zoom a PDF opens at (shared/reader-settings.ts). */
  reader: ReaderSettings
  /** The browser a linked project's sign-in is copied from: the system's default, or one Key can read. */
  signInBrowser: SignInBrowser
  /** First-use tips: which were seen, and whether they show at all (kept here, not in a
   *  view's storage, so every view agrees and clearing a profile's storage keeps them). */
  tips: TipsSetting
  /** General web search engines (Tavily, Firecrawl …): the order they are asked in, what
   *  happens when one fails or runs out, and whether to narrow to scholarly sources. */
  webEngines: WebEnginesSetting
  /** Spelling & AutoCorrect, for every editor (main/spelling.ts, docs/spelling.md). */
  spelling: SpellingSetting
  /** Institutional access: the institution, and the browser route for PDFs and its pace
   *  (main/access-route.ts, docs/institutional-access.md). */
  access: AccessSetting
}
export interface WebEnginesSetting {
  order: string[]
  fallback: 'next' | 'stop'
  scholarly: boolean
}
export interface ReadingModeSetting {
  pdf: boolean
  web: boolean
}
export interface TipsSetting {
  seen: string[]
  off: boolean
}
export type SignInBrowser = 'default' | 'chrome' | 'edge' | 'brave' | 'arc' | 'vivaldi' | 'chromium' | 'firefox' | 'safari'
const SIGN_IN_BROWSERS: SignInBrowser[] = ['default', 'chrome', 'edge', 'brave', 'arc', 'vivaldi', 'chromium', 'firefox', 'safari']
export type OpenAtLaunch = 'workspaces' | 'restore' | 'last'
export interface WebProviderSetting {
  enabled?: boolean
  apiKey?: string
  /** A self-hosted engine's address (SearXNG). */
  baseUrl?: string
}
/** The link contexts' placements: known values under plain ids, at most 50. */
function linkPlacement(value: unknown): Record<string, 'here' | 'tab' | 'split'> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, 'here' | 'tab' | 'split'> = {}
  for (const [id, where] of Object.entries(value as Record<string, unknown>).slice(0, 50))
    if (/^[a-z][a-z0-9.-]{0,63}$/.test(id) && (where === 'here' || where === 'tab' || where === 'split')) out[id] = where
  return out
}
const DEFAULTS: AppSettings = { keyboard: DEFAULT_KEYBOARD, webEngines: { order: [], fallback: 'next', scholarly: false }, theme: 'system', onboarded: false, layoutModel: true, modelsAutoDownload: true, modelsOwnSourcesOnly: false, zoteroSync: false, openalex: true, openalexMailto: '', openalexApiKey: '', webProviders: {}, addFromSource: 'ask', citationStyle: 'apa', citationLocale: 'en-US', citationHost: '', findPdfOnAdd: false, openAtLaunch: 'workspaces', newTabPosition: 'next', linkPlacement: {}, menuBarExtra: false, signInBrowser: 'default', tips: { seen: [], off: false }, readingMode: { pdf: false, web: false }, reader: DEFAULT_READER, spelling: DEFAULT_SPELLING, access: DEFAULT_ACCESS }

export class AppSettingsStore {
  private value: AppSettings = { ...DEFAULTS }
  constructor(private readonly path: string) {}

  async load(): Promise<AppSettings> {
    try {
      const stored = JSON.parse(await readFile(this.path, 'utf8'))
      this.value = sanitize({ ...DEFAULTS, ...stored })
    } catch {
      this.value = { ...DEFAULTS }
    }
    apply(this.value)
    return this.get()
  }
  get(): AppSettings {
    return { ...this.value }
  }
  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    this.value = sanitize({ ...this.value, ...patch })
    apply(this.value)
    await mkdir(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.${randomUUID()}.tmp`
    await writeFile(temporary, JSON.stringify(this.value, null, 2))
    await rename(temporary, this.path)
    return this.get()
  }
}

function sanitize(input: AppSettings): AppSettings {
  return {
    keyboard: sanitizeKeyboard(input.keyboard),
    theme: (['system', 'light', 'dark'] as const).includes(input.theme) ? input.theme : 'system',
    onboarded: input.onboarded === true,
    layoutModel: input.layoutModel !== false,
    modelsAutoDownload: input.modelsAutoDownload !== false,
    modelsOwnSourcesOnly: input.modelsOwnSourcesOnly === true,
    zoteroSync: input.zoteroSync === true,
    openalex: input.openalex !== false,
    openalexMailto: typeof input.openalexMailto === 'string' && /^[^\s@]+@[^\s@]+$/.test(input.openalexMailto.trim()) ? input.openalexMailto.trim() : '',
    openalexApiKey: typeof input.openalexApiKey === 'string' ? input.openalexApiKey.trim().slice(0, 200) : '',
    webProviders: webProviders(input.webProviders),
    addFromSource: (['ask', 'origin', 'library'] as const).includes(input.addFromSource) ? input.addFromSource : 'ask',
    findPdfOnAdd: input.findPdfOnAdd === true,
    citationHost: citationHostSetting(input.citationHost),
    citationStyle: typeof input.citationStyle === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(input.citationStyle) ? input.citationStyle : 'apa',
    openAtLaunch: (['workspaces', 'restore', 'last'] as const).includes(input.openAtLaunch) ? input.openAtLaunch : 'workspaces',
    newTabPosition: input.newTabPosition === 'end' ? 'end' : 'next',
    linkPlacement: linkPlacement(input.linkPlacement),
    menuBarExtra: input.menuBarExtra === true,
    signInBrowser: SIGN_IN_BROWSERS.includes(input.signInBrowser) ? input.signInBrowser : 'default',
    citationLocale: typeof input.citationLocale === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(input.citationLocale) ? input.citationLocale : 'en-US',
    tips: tips(input.tips),
    readingMode: { pdf: input.readingMode?.pdf === true, web: input.readingMode?.web === true },
    reader: sanitizeReader(input.reader),
    webEngines: webEngines(input.webEngines),
    spelling: sanitizeSpelling(input.spelling),
    access: sanitizeAccess(input.access),
  }
}

function tips(input: unknown): TipsSetting {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<TipsSetting>
  const seen = Array.isArray(value.seen) ? [...new Set(value.seen.filter((s): s is string => typeof s === 'string' && /^[a-z0-9.-]{1,64}$/.test(s)))].slice(0, 300) : []
  return { seen, off: value.off === true }
}

function webProviders(input: unknown): Record<string, WebProviderSetting> {
  const out: Record<string, WebProviderSetting> = {}
  if (!input || typeof input !== 'object') return out
  for (const [id, value] of Object.entries(input as Record<string, WebProviderSetting>).slice(0, 20)) {
    if (!/^[a-z0-9-]{1,32}$/.test(id) || !value || typeof value !== 'object') continue
    const entry: WebProviderSetting = {}
    if (typeof value.enabled === 'boolean') entry.enabled = value.enabled
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) entry.apiKey = value.apiKey.trim().slice(0, 200)
    if (typeof value.baseUrl === 'string' && /^https?:\/\/[^\s]+$/i.test(value.baseUrl.trim())) entry.baseUrl = value.baseUrl.trim().replace(/\/+$/, '').slice(0, 300)
    out[id] = entry
  }
  return out
}

function webEngines(input: unknown): WebEnginesSetting {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<WebEnginesSetting>
  const order = Array.isArray(value.order) ? [...new Set(value.order.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id)))].slice(0, 30) : []
  return { order, fallback: value.fallback === 'stop' ? 'stop' : 'next', scholarly: value.scholarly === true }
}

// Every view (shell, readers, browser pages) follows prefers-color-scheme, which this sets.
// Library hosts read the layout setting from the environment when they start.
function apply(settings: AppSettings) {
  nativeTheme.themeSource = settings.theme
  process.env.KEY_LAYOUT_MODEL_ENABLED = settings.layoutModel ? '1' : '0'
  process.env.KEY_MODEL_DIR = modelDir()
  // Test runs never download unless the launcher opted in (the hosts' default under tests).
  if (launchedAutoDownload === undefined && !isTestRun()) process.env.KEY_MODELS_AUTO_DOWNLOAD = settings.modelsAutoDownload ? '1' : '0'
  // Hosts started from now on read it; running ones are told (main/shell-main.ts).
  process.env.KEY_MODELS_OWN_ONLY = settings.modelsOwnSourcesOnly ? '1' : '0'
  process.env.KEY_OPENALEX_ENABLED = settings.openalex ? '1' : '0'
  process.env.KEY_OPENALEX_MAILTO = settings.openalexMailto
  // API keys never go through the environment (children would inherit them): hosts get the
  // OpenAlex key over their IPC channel (see services/ and the registry's prelude).
  delete process.env.KEY_OPENALEX_API_KEY
}

/** Versions, data locations and whether a Zotero library is present on this Mac. */
export async function appInfo(workspaceParent: string) {
  // KEY_ZOTERO_DATA_DIR points automated checks at a fixture library.
  const zoteroDir = process.env.KEY_ZOTERO_DATA_DIR ?? join(homedir(), 'Zotero')
  const zoteroFound = await access(join(zoteroDir, 'zotero.sqlite')).then(
    () => true,
    () => false,
  )
  return {
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    userData: app.getPath('userData'),
    workspaceParent,
    modelDir: modelDir(),
    zoteroDir,
    zoteroFound,
    notices: await bundledNotices(),
  }
}

/** The acknowledgements file packaging ships (Resources/), or the generated copy in a dev build. */
async function bundledNotices(): Promise<string | null> {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'THIRD-PARTY-NOTICES.txt')]
    : [join(app.getAppPath(), 'build', 'THIRD-PARTY-NOTICES.txt')]
  for (const path of candidates) {
    if (await access(path).then(() => true, () => false)) return path
  }
  return null
}
