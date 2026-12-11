export type XmlRpcScalar = string | number | boolean
export type XmlRpcValue = XmlRpcScalar | XmlRpcValue[] | { [key: string]: XmlRpcValue }

export interface WebflowSubmission {
  id: string
  displayName?: string
  siteId?: string
  workspaceId?: string
  dateSubmitted?: string
  formResponse?: Record<string, unknown>
  localeId?: string | null
  publishedPath?: string | null
}

export interface WebflowSubmissionPage {
  formSubmissions: WebflowSubmission[]
  pagination: {
    limit: number
    offset: number
    total: number
  }
}

export interface WebflowGateway {
  listSubmissions(input: { offset: number; limit: number }): Promise<WebflowSubmissionPage>
}

export interface PartnerInput {
  name: string
  email: string
  phone: string
}

export interface TicketInput {
  name: string
  description: string
  partner_name: string
  partner_email: string
  partner_phone: string
  x_webflow_submission_id: string
  x_webflow_page: string
  x_webflow_locale: string
}

export interface MappedSubmission {
  partner: PartnerInput | null
  ticket: TicketInput
}

export interface OdooTicketValues extends TicketInput {
  partner_id?: number
  team_id: number
  tag_ids: number[][]
}

export interface OdooGateway {
  authenticate(): Promise<number>
  listProcessedSubmissionIds(limit: number): Promise<string[]>
  findTicketBySubmissionId(submissionId: string): Promise<number | null>
  findPartnerByEmail(email: string): Promise<number | null>
  createPartner(values: PartnerInput): Promise<number>
  createTicket(values: OdooTicketValues): Promise<number>
  findOrCreateTag(name: string): Promise<number>
}

export interface MappingOptions {
  localeMap: Record<string, string>
  defaultLocale: string
}

export interface SyncConfig {
  webflow: {
    token: string
    siteId: string
    apiBaseUrl: string
    formNames: string[]
    localeMap: Record<string, string>
    defaultLocale: string
    pageSize: number
    requestIntervalMs: number
    sourceFilter: string[]
  }
  odoo: {
    url: string
    db: string
    username: string
    apiKey: string
    teamId: number
    tagName: string
    timeoutMs: number
    knownIdsLimit: number
  }
  startDate: Date
  startLookbackMs: number
  dryRun: boolean
  webhookSecret?: string
  pollIntervalMs: number
  lockPath: string
  lockTtlMs: number
}

export interface SyncSummary {
  status: 'completed' | 'skipped'
  read: number
  eligible: number
  created: number
  skippedExisting: number
  skippedFiltered: number
  errors: number
  dryRun: boolean
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void
  warn(event: string, fields?: Record<string, unknown>): void
  error(event: string, error: unknown, fields?: Record<string, unknown>): void
}
