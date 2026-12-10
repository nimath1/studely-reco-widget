import type { WebflowGateway, WebflowSubmission, WebflowSubmissionPage } from '../types.js'
import { fetchHttp, type FetchLike } from './http.js'

export interface WebflowFormsClientConfig {
  siteId: string
  token: string
  baseUrl: string
  timeoutMs: number
}

function invalid(message: string): never {
  throw new Error(`Webflow form_submissions ${message}`)
}

function asSubmission(value: unknown): WebflowSubmission {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('invalide: soumission non objet')
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || row.id.length === 0) invalid('invalide: id')
  if (typeof row.displayName !== 'string') invalid('invalide: displayName')
  if (typeof row.dateSubmitted !== 'string') invalid('invalide: dateSubmitted')
  if (!row.formResponse || typeof row.formResponse !== 'object' || Array.isArray(row.formResponse))
    invalid('invalide: formResponse')
  if (row.localeId !== undefined && row.localeId !== null && typeof row.localeId !== 'string')
    invalid('invalide: localeId')
  if (
    row.publishedPath !== undefined &&
    row.publishedPath !== null &&
    typeof row.publishedPath !== 'string'
  )
    invalid('invalide: publishedPath')

  return {
    id: row.id,
    displayName: row.displayName,
    dateSubmitted: row.dateSubmitted,
    formResponse: row.formResponse as Record<string, unknown>,
    localeId: row.localeId,
    publishedPath: typeof row.publishedPath === 'string' ? row.publishedPath : undefined
  }
}

export class WebflowFormsClient implements WebflowGateway {
  constructor(
    private readonly config: WebflowFormsClientConfig,
    private readonly fetchFn: FetchLike = fetchHttp
  ) {}

  async listSubmissions(input: { offset: number; limit: number }): Promise<WebflowSubmissionPage> {
    const { offset, limit } = input
    let baseUrl = this.config.baseUrl
    while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1)
    const url = new URL(
      `${baseUrl}/v2/sites/${encodeURIComponent(this.config.siteId)}/form_submissions`
    )
    url.searchParams.set('limit', String(limit))
    url.searchParams.set('offset', String(offset))

    const response = await this.fetchFn(url, {
      headers: {
        authorization: `Bearer ${this.config.token}`,
        accept: 'application/json'
      },
      signal: AbortSignal.timeout(this.config.timeoutMs)
    })
    if (!response.ok) throw new Error(`Webflow HTTP ${response.status}`)

    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || Array.isArray(body))
      invalid('invalide: corps non objet')
    const record = body as Record<string, unknown>
    if (!Array.isArray(record.formSubmissions)) invalid('invalide: formSubmissions')

    const paginationRaw = record.pagination
    const pagination =
      paginationRaw && typeof paginationRaw === 'object' && !Array.isArray(paginationRaw)
        ? {
            limit: Number((paginationRaw as Record<string, unknown>).limit ?? limit),
            offset: Number((paginationRaw as Record<string, unknown>).offset ?? offset),
            total: Number((paginationRaw as Record<string, unknown>).total ?? 0)
          }
        : { limit, offset, total: 0 }

    return {
      formSubmissions: record.formSubmissions.map(asSubmission),
      pagination
    }
  }
}
