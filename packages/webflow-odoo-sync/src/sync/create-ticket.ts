import { mapSubmission } from './mapping.js'
import type { Logger, OdooGateway, SyncConfig, WebflowSubmission } from '../types.js'

export interface CreateTicketDeps {
  config: SyncConfig
  odoo: OdooGateway
  logger: Logger
}

export async function createTicketForSubmission(
  submission: WebflowSubmission,
  deps: CreateTicketDeps,
  dryRun: boolean
): Promise<void> {
  const { config, odoo, logger } = deps
  const mapped = mapSubmission(submission, {
    localeMap: config.webflow.localeMap,
    defaultLocale: config.webflow.defaultLocale
  })

  if (dryRun) {
    logger.info('sync.ticket.dry_run', { submissionId: submission.id })
    return
  }

  let partnerId: number | null = null
  if (mapped.partner) {
    partnerId = await odoo.findPartnerByEmail(mapped.partner.email)
    partnerId ??= await odoo.createPartner(mapped.partner)
  }

  const tagId = await odoo.findOrCreateTag(config.odoo.tagName)
  const ticketId = await odoo.createTicket({
    ...mapped.ticket,
    ...(partnerId ? { partner_id: partnerId } : {}),
    team_id: config.odoo.teamId,
    tag_ids: [[4, tagId]]
  })
  logger.info('sync.ticket.created', { submissionId: submission.id, ticketId })
}
