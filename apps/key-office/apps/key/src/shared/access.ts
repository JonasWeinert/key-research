// The app setting `access` (Settings › Library access): the institution, the browser route for
// PDFs and its pace. Part of the settings storage, which keeps and validates every app setting
// (main/app-settings.ts); org.key.access shows and uses it (plugins/org.key.access). It holds no
// secret: sign-ins stay in the person's browser.
/** [least, most] seconds between two fetches from one publisher. */
export type PaceRange = [number, number]
export interface AccessInstitution {
  /** The institution's identity for sign-ins (its SAML entity ID), from the lookup. */
  entityId: string
  name: string
  domain?: string
  logo?: string
}
export interface AccessSetting {
  institution?: AccessInstitution
  /** Fetch PDFs through a connected browser (the Key extension) when Key cannot get them itself. */
  browserRoute: boolean
  /** The paired browser preferred for it; any connected one otherwise. */
  browser?: string
  /** The pause between two fetches from one publisher, and per publisher where set. */
  pace: { default: PaceRange; publishers: Record<string, PaceRange> }
}
export const DEFAULT_ACCESS: AccessSetting = { browserRoute: true, pace: { default: [2, 3], publishers: { elsevier: [5, 7] } } }

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
/** A pause as [least, most] seconds: at least half a second, at most two minutes, in order. */
export function paceRange(input: unknown, fallback: PaceRange): PaceRange {
  if (!Array.isArray(input) || input.length !== 2 || !input.every((n) => typeof n === 'number' && Number.isFinite(n))) return fallback
  const min = Math.min(120, Math.max(0.5, input[0]))
  return [min, Math.min(120, Math.max(min, input[1]))]
}
export function sanitizeAccess(input: unknown): AccessSetting {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<AccessSetting>
  const from = value.institution as Partial<AccessInstitution> | undefined
  const entityId = text(from?.entityId, 500)
  const institution = entityId && text(from?.name, 300) ? { entityId, name: text(from?.name, 300), ...(text(from?.domain, 253) ? { domain: text(from?.domain, 253).toLowerCase() } : {}), ...(/^https:\/\//i.test(text(from?.logo, 1000)) ? { logo: text(from?.logo, 1000) } : {}) } : undefined
  const publishers: Record<string, PaceRange> = {}
  for (const [id, range] of Object.entries(value.pace?.publishers ?? {}).slice(0, 200)) if (/^[a-z0-9_-]{1,40}$/.test(id)) publishers[id] = paceRange(range, DEFAULT_ACCESS.pace.default)
  return {
    ...(institution ? { institution } : {}),
    browserRoute: value.browserRoute !== false,
    ...(text(value.browser, 20) ? { browser: text(value.browser, 20) } : {}),
    pace: { default: paceRange(value.pace?.default, DEFAULT_ACCESS.pace.default), publishers: value.pace?.publishers ? publishers : { ...DEFAULT_ACCESS.pace.publishers } },
  }
}
