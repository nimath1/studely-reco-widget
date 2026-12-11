import type { SyncConfig } from './types.js'

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim()
  if (!value) throw new Error(`${key} requis`)
  return value
}

function optional(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const value = env[key]?.trim()
  if (!value) return fallback
  return value
}

function parsePositiveInt(raw: string, key: string, maximum = Number.MAX_SAFE_INTEGER): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`${key} invalide`)
  return value
}

function positiveInt(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  maximum = Number.MAX_SAFE_INTEGER
): number {
  const raw = env[key]?.trim()
  if (!raw) return fallback
  return parsePositiveInt(raw, key, maximum)
}

function requiredPositiveInt(env: NodeJS.ProcessEnv, key: string): number {
  return parsePositiveInt(required(env, key), key)
}

function booleanValue(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase()
  if (!raw) return fallback
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true
  if (['0', 'false', 'no', 'off'].includes(raw)) return false
  throw new Error(`${key} invalide`)
}

function urlValue(raw: string, key: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${key} invalide`)
  }

  const isLocalHttp =
    url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
  if (url.protocol !== 'https:' && !isLocalHttp) throw new Error(`${key} doit être HTTPS`)
  return url.toString().replace(/\/$/, '')
}

function localeMap(env: NodeJS.ProcessEnv): Record<string, string> {
  const raw = env.WEBFLOW_LOCALE_MAP?.trim()
  if (!raw) return {}

  const invalid = (reason: string) =>
    new Error(
      `WEBFLOW_LOCALE_MAP invalide: ${reason}. Format attendu: {"localeId":"fr"}. Recu: ${raw.slice(0, 80)}`
    )

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw invalid('JSON non parseable')
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw invalid('pas un objet JSON')
  const entries = Object.entries(parsed)
  if (entries.some(([, value]) => typeof value !== 'string')) throw invalid('valeurs non texte')
  return Object.fromEntries(entries)
}

function formNames(env: NodeJS.ProcessEnv): string[] {
  const raw = optional(env, 'WEBFLOW_FORM_NAMES', 'Message Form')
  const names = raw
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  if (names.length === 0) throw new Error('WEBFLOW_FORM_NAMES invalide')
  return names
}

function startDate(env: NodeJS.ProcessEnv): Date {
  const raw = optional(env, 'START_DATE', '2026-12-02T18:18:38Z')
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) throw new Error('START_DATE invalide')
  return date
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SyncConfig {
  return {
    webflow: {
      token: required(env, 'WEBFLOW_TOKEN'),
      siteId: optional(env, 'WEBFLOW_SITE_ID', '68eaae26b2ec514e9b948550'),
      apiBaseUrl: urlValue(
        optional(env, 'WEBFLOW_API_BASE_URL', 'https://api.webflow.com'),
        'WEBFLOW_API_BASE_URL'
      ),
      formNames: formNames(env),
      localeMap: localeMap(env),
      defaultLocale: optional(env, 'WEBFLOW_DEFAULT_LOCALE', 'fr'),
      pageSize: positiveInt(env, 'WEBFLOW_PAGE_SIZE', 100, 100),
      requestIntervalMs: positiveInt(env, 'WEBFLOW_REQUEST_INTERVAL_MS', 1000),
      sourceFilter: (env.WEBFLOW_SOURCE_FILTER ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    },
    odoo: {
      url: urlValue(required(env, 'ODOO_URL'), 'ODOO_URL'),
      db: required(env, 'ODOO_DB'),
      username: required(env, 'ODOO_USERNAME'),
      apiKey: required(env, 'ODOO_API_KEY'),
      teamId: requiredPositiveInt(env, 'ODOO_TEAM_ID'),
      tagName: optional(env, 'ODOO_TAG_NAME', 'Site web'),
      timeoutMs: positiveInt(env, 'ODOO_TIMEOUT_MS', 30_000),
      knownIdsLimit: positiveInt(env, 'ODOO_KNOWN_IDS_LIMIT', 5000)
    },
    startDate: startDate(env),
    startLookbackMs: positiveInt(env, 'START_LOOKBACK_MS', 3_600_000),
    dryRun: booleanValue(env, 'DRY_RUN', false),
    webhookSecret: (() => {
      const value = env.WEBFLOW_WEBHOOK_SECRET?.trim()
      if (!value) return undefined
      return value
    })(),
    pollIntervalMs: positiveInt(env, 'POLL_INTERVAL_MS', 300_000),
    lockPath: optional(env, 'LOCK_PATH', './webflow-odoo-sync.lock'),
    lockTtlMs: positiveInt(env, 'LOCK_TTL_MS', 1_800_000)
  }
}
