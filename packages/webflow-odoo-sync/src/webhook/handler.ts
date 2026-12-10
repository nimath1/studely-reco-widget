import { createTicketForSubmission } from '../sync/create-ticket.js'
import type { Logger, OdooGateway, SyncConfig, WebflowSubmission } from '../types.js'
import { verifyWebflowSignature } from './verify.js'

export interface WebhookInput {
  rawBody: string
  signature: string | undefined
  timestamp: string | undefined
  secret: string
  nowMs: number
}

export interface WebhookDeps {
  config: SyncConfig
  odoo: OdooGateway
  logger: Logger
}

export interface WebhookResult {
  status: number
  outcome: 'created' | 'duplicate' | 'ignored' | 'rejected' | 'error'
  submissionId?: string
}

function asPayload(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const event = body as Record<string, unknown>
  if (event.triggerType !== 'form_submission') return null
  const payload = event.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  return payload as Record<string, unknown>
}

function toSubmission(payload: Record<string, unknown>): WebflowSubmission | null {
  const id = payload.id
  const data = payload.data
  if (typeof id !== 'string' || !id) return null
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (typeof payload.name !== 'string') return null

  return {
    id,
    displayName: payload.name,
    dateSubmitted: typeof payload.submittedAt === 'string' ? payload.submittedAt : undefined,
    formResponse: data as Record<string, unknown>,
    localeId: typeof payload.localeId === 'string' ? payload.localeId : null
  }
}

export async function handleFormSubmissionWebhook(
  input: WebhookInput,
  deps: WebhookDeps
): Promise<WebhookResult> {
  const { config, odoo, logger } = deps

  if (
    !verifyWebflowSignature(
      input.secret,
      input.timestamp ?? '',
      input.rawBody,
      input.signature ?? '',
      input.nowMs
    )
  ) {
    logger.warn('webhook.signature.rejected')
    return { status: 401, outcome: 'rejected' }
  }

  let body: unknown
  try {
    body = JSON.parse(input.rawBody)
  } catch {
    return { status: 400, outcome: 'rejected' }
  }

  const event = body as Record<string, unknown>
  if (!event || typeof event !== 'object' || event.triggerType !== 'form_submission') {
    return { status: 200, outcome: 'ignored' }
  }

  const payload = asPayload(body)
  const submission = payload ? toSubmission(payload) : null
  if (!submission) return { status: 400, outcome: 'rejected' }

  if (!config.webflow.formNames.includes(submission.displayName ?? '')) {
    logger.info('webhook.form.ignored', { submissionId: submission.id })
    return { status: 200, outcome: 'ignored', submissionId: submission.id }
  }

  if (config.webflow.sourceFilter.length > 0) {
    const source = submission.formResponse?.Source
    if (typeof source !== 'string' || !config.webflow.sourceFilter.includes(source)) {
      logger.info('webhook.source.ignored', { submissionId: submission.id })
      return { status: 200, outcome: 'ignored', submissionId: submission.id }
    }
  }

  try {
    await odoo.authenticate()
    const existing = await odoo.findTicketBySubmissionId(submission.id)
    if (existing !== null) {
      logger.info('webhook.submission.duplicate', {
        submissionId: submission.id,
        ticketId: existing
      })
      return { status: 200, outcome: 'duplicate', submissionId: submission.id }
    }

    await createTicketForSubmission(submission, deps, config.dryRun)
    return { status: 200, outcome: 'created', submissionId: submission.id }
  } catch (error) {
    logger.error(
      'webhook.ticket.error',
      error instanceof Error ? error : new Error('UnknownError'),
      {
        submissionId: submission.id
      }
    )
    return { status: 500, outcome: 'error', submissionId: submission.id }
  }
}
