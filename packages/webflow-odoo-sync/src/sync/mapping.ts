import type { MappedSubmission, MappingOptions, WebflowSubmission } from '../types.js'

const canonicalKeys = new Set(['firstname', 'lastname', 'email', 'phone', 'message'])

function isCanonicalKey(normalized: string): boolean {
  return canonicalKeys.has(normalized) || normalized.startsWith('phone')
}

function normalizeKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function extraText(value: unknown): string {
  const scalar = scalarText(value)
  if (scalar) return scalar
  if (Array.isArray(value) || (value !== null && typeof value === 'object')) {
    const json = JSON.stringify(value)
    return json ?? ''
  }
  return ''
}

function canonicalFields(formResponse: Record<string, unknown>): Map<string, unknown> {
  const fields = new Map<string, unknown>()
  for (const [key, value] of Object.entries(formResponse)) {
    const normalized = normalizeKey(key)
    if (!fields.has(normalized)) fields.set(normalized, value)
  }
  return fields
}

function multilineHtml(value: string): string {
  return value
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => escapeHtml(line))
    .join('<br>')
}

function combinePageLink(source: string, pageUrl: string): string {
  if (!source) return pageUrl
  if (!pageUrl) return source
  if (source.includes(pageUrl)) return source
  let base = source
  while (base.endsWith('/')) base = base.slice(0, -1)
  return base + (pageUrl.startsWith('/') ? pageUrl : `/${pageUrl}`)
}

function formatSubmittedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} à ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} (UTC)`
}

function extractPhone(fields: Map<string, unknown>): string {
  const direct = scalarText(fields.get('phone'))
  if (direct) return direct
  for (const [key, value] of fields)
    if (key.startsWith('phone')) {
      const text = scalarText(value)
      if (text) return text
    }
  return ''
}

function buildDescriptionLines(
  formResponse: Record<string, unknown>,
  message: string,
  dateSubmitted?: string
): string[] {
  const lines: string[] = []
  if (message) lines.push(`Message : ${multilineHtml(message)}`)
  if (dateSubmitted) lines.push(`Soumis le ${escapeHtml(formatSubmittedAt(dateSubmitted))}`)

  let sourceText = ''
  let pageUrlText = ''
  for (const [key, value] of Object.entries(formResponse)) {
    const normalized = normalizeKey(key)
    if (isCanonicalKey(normalized)) continue
    if (normalized === 'source') {
      sourceText = extraText(value)
      continue
    }
    if (normalized === 'pageurl') {
      pageUrlText = extraText(value)
      continue
    }
    const text = extraText(value)
    if (text) lines.push(`${escapeHtml(key)} : ${escapeHtml(text)}`)
  }

  const pageLink = combinePageLink(sourceText, pageUrlText)
  if (pageLink) lines.push(`Page : ${escapeHtml(pageLink)}`)
  return lines
}

export function mapSubmission(
  submission: WebflowSubmission,
  options: MappingOptions
): MappedSubmission {
  const formResponse = submission.formResponse ?? {}
  const fields = canonicalFields(formResponse)
  const firstname = scalarText(fields.get('firstname'))
  const lastname = scalarText(fields.get('lastname'))
  const email = scalarText(fields.get('email')).toLowerCase()
  const phone = extractPhone(fields)
  const message = scalarText(fields.get('message'))
  const fullName = [firstname, lastname].filter(Boolean).join(' ').trim()
  const displayName = fullName || email || 'Visiteur inconnu'
  const locale = submission.localeId
    ? (options.localeMap[submission.localeId] ?? '')
    : options.defaultLocale
  const descriptionLines = buildDescriptionLines(formResponse, message, submission.dateSubmitted)

  const partner = email
    ? {
        name: fullName || email,
        email,
        phone
      }
    : null

  return {
    partner,
    ticket: {
      name: `Contact par formulaire du site web – ${displayName}`,
      description: descriptionLines.join('<br>'),
      partner_name: fullName,
      partner_email: email,
      partner_phone: phone,
      x_webflow_submission_id: submission.id,
      x_webflow_page: typeof submission.publishedPath === 'string' ? submission.publishedPath : '',
      x_webflow_locale: locale
    }
  }
}
