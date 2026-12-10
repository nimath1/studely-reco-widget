import type { MappedSubmission, MappingOptions, WebflowSubmission } from '../types.js'

const canonicalKeys = new Set(['firstname', 'lastname', 'email', 'phone', 'message'])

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

export function mapSubmission(
  submission: WebflowSubmission,
  options: MappingOptions
): MappedSubmission {
  const formResponse = submission.formResponse ?? {}
  const fields = canonicalFields(formResponse)
  const firstname = scalarText(fields.get('firstname'))
  const lastname = scalarText(fields.get('lastname'))
  const email = scalarText(fields.get('email')).toLowerCase()
  const phone = scalarText(fields.get('phone'))
  const message = scalarText(fields.get('message'))
  const fullName = [firstname, lastname].filter(Boolean).join(' ').trim()
  const displayName = fullName || email || 'Visiteur inconnu'
  const locale = submission.localeId
    ? (options.localeMap[submission.localeId] ?? '')
    : options.defaultLocale
  const descriptionLines: string[] = []

  if (message) descriptionLines.push(multilineHtml(message))
  if (submission.dateSubmitted)
    descriptionLines.push(`Soumis le ${escapeHtml(submission.dateSubmitted)}`)

  for (const [key, value] of Object.entries(formResponse)) {
    if (canonicalKeys.has(normalizeKey(key))) continue
    const text = extraText(value)
    const label = normalizeKey(key) === 'source' ? 'Page' : key
    if (text) descriptionLines.push(`${escapeHtml(label)} : ${escapeHtml(text)}`)
  }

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
