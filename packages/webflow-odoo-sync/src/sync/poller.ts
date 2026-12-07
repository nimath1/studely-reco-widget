import { mapSubmission } from './mapping.js'
import type {
  Logger,
  OdooGateway,
  SyncConfig,
  SyncSummary,
  WebflowGateway,
  WebflowSubmission
} from '../types.js'

export interface SyncLock {
  acquire(): Promise<boolean>
  release(): Promise<void>
}

export interface SyncRunnerDeps {
  config: SyncConfig
  webflow: WebflowGateway
  odoo: OdooGateway
  logger: Logger
  lock: SyncLock
  sleep?: (ms: number) => Promise<void>
}

interface Collection {
  candidates: WebflowSubmission[]
  read: number
  skippedExisting: number
  skippedFiltered: number
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function emptySummary(status: SyncSummary['status'], dryRun: boolean): SyncSummary {
  return {
    status,
    read: 0,
    eligible: 0,
    created: 0,
    skippedExisting: 0,
    skippedFiltered: 0,
    errors: 0,
    dryRun
  }
}

function timestamp(submission: WebflowSubmission): number {
  return Date.parse(submission.dateSubmitted ?? '')
}

function classify(
  submission: WebflowSubmission,
  config: SyncConfig,
  processedIds: ReadonlySet<string>,
  cutoffMs: number
): 'candidate' | 'existing' | 'filtered' | 'outside-window' {
  if (!config.webflow.formNames.includes(submission.displayName ?? '')) return 'filtered'
  const submittedAt = timestamp(submission)
  if (!Number.isFinite(submittedAt)) return 'filtered'
  if (submittedAt < cutoffMs) return 'outside-window'
  if (processedIds.has(submission.id)) return 'existing'
  return 'candidate'
}

function collectSubmissions(
  submissions: WebflowSubmission[],
  result: Collection,
  seenThisRun: Set<string>,
  processedIds: ReadonlySet<string>,
  config: SyncConfig,
  cutoffMs: number
): void {
  for (const submission of submissions) {
    if (seenThisRun.has(submission.id)) {
      result.skippedExisting += 1
      continue
    }
    seenThisRun.add(submission.id)
    const category = classify(submission, config, processedIds, cutoffMs)
    if (category === 'candidate') result.candidates.push(submission)
    else if (category === 'existing') result.skippedExisting += 1
    else if (category === 'filtered') result.skippedFiltered += 1
  }
}

async function collectCandidates(
  deps: SyncRunnerDeps,
  processedIds: Set<string>
): Promise<Collection> {
  const { config, webflow, sleep = defaultSleep } = deps
  const result: Collection = { candidates: [], read: 0, skippedExisting: 0, skippedFiltered: 0 }
  const seenThisRun = new Set<string>()
  const cutoffMs = config.startDate.getTime() - config.startLookbackMs
  let offset = 0

  for (;;) {
    const limit = config.webflow.pageSize
    const page = await webflow.listSubmissions({ offset, limit })
    const submissions = page.formSubmissions
    result.read += submissions.length
    collectSubmissions(submissions, result, seenThisRun, processedIds, config, cutoffMs)

    if (submissions.length < limit) break
    if (page.pagination.total > 0 && offset + submissions.length >= page.pagination.total) break
    offset += submissions.length
    if (config.webflow.requestIntervalMs > 0) await sleep(config.webflow.requestIntervalMs)
  }

  result.candidates.sort((left, right) => timestamp(left) - timestamp(right))
  return result
}

function safeOperationalError(error: unknown): Error {
  return new Error(error instanceof Error ? error.name : 'UnknownError')
}

async function processSubmission(
  submission: WebflowSubmission,
  deps: SyncRunnerDeps,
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
    if (partnerId === null) partnerId = await odoo.createPartner(mapped.partner)
  }

  const ticketId = await odoo.createTicket({
    ...mapped.ticket,
    ...(partnerId ? { partner_id: partnerId } : {}),
    team_id: config.odoo.teamId,
    tag_ids: [[4, config.odoo.tagId]]
  })
  logger.info('sync.ticket.created', { submissionId: submission.id, ticketId })
}

export async function runSync(deps: SyncRunnerDeps): Promise<SyncSummary> {
  const { config, logger, lock } = deps
  const summary = emptySummary('completed', config.dryRun)
  const acquired = await lock.acquire()
  if (!acquired) {
    logger.warn('sync.lock.skipped')
    return emptySummary('skipped', config.dryRun)
  }

  try {
    logger.info('sync.start', { dryRun: config.dryRun })
    await deps.odoo.authenticate()
    const processedIds = new Set(
      await deps.odoo.listProcessedSubmissionIds(config.odoo.knownIdsLimit)
    )
    const collected = await collectCandidates(deps, processedIds)
    summary.read = collected.read
    summary.eligible = collected.candidates.length
    summary.skippedExisting = collected.skippedExisting
    summary.skippedFiltered = collected.skippedFiltered

    for (const submission of collected.candidates) {
      try {
        await processSubmission(submission, deps, config.dryRun)
        processedIds.add(submission.id)
        summary.created += 1
      } catch (error) {
        summary.errors += 1
        logger.error('sync.ticket.error', safeOperationalError(error), {
          submissionId: submission.id
        })
      }
    }

    logger.info('sync.end', { ...summary, status: undefined })
    return summary
  } finally {
    await lock.release()
  }
}
