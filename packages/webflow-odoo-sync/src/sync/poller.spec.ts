import { describe, expect, it } from 'vitest'

import { runSync, type SyncLock } from './poller.js'
import { createLogger } from '../logger.js'
import type { OdooGateway, SyncConfig, WebflowGateway, WebflowSubmission } from '../types.js'

function submission(
  id: string,
  date: string,
  form = 'Message Form',
  email = `${id}@example.com`
): WebflowSubmission {
  return {
    id,
    displayName: form,
    dateSubmitted: date,
    formResponse: { firstname: 'A', lastname: id, Email: email, Message: `msg ${id}` },
    localeId: 'fr-id',
    publishedPath: '/'
  }
}

function config(overrides: Partial<SyncConfig> = {}): SyncConfig {
  return {
    webflow: {
      token: 't',
      siteId: 's',
      apiBaseUrl: 'https://api.webflow.com',
      formNames: ['Message Form'],
      localeMap: { 'fr-id': 'fr' },
      defaultLocale: 'fr',
      pageSize: 2,
      requestIntervalMs: 0,
      sourceFilter: []
    },
    odoo: {
      url: 'https://odoo.example.com',
      db: 'db',
      username: 'u',
      apiKey: 'k',
      teamId: 7,
      tagName: 'Site web',
      timeoutMs: 1000,
      knownIdsLimit: 100
    },
    startDate: new Date('2026-12-03T10:00:00.000Z'),
    startLookbackMs: 60_000,
    dryRun: true,
    pollIntervalMs: 300_000,
    lockPath: 'x',
    lockTtlMs: 60_000,
    ...overrides
  }
}

function webflow(pages: WebflowSubmission[][]): WebflowGateway & { calls: number } {
  let calls = 0
  return {
    get calls() {
      return calls
    },
    async listSubmissions({ offset }) {
      calls += 1
      const page = pages[offset / 2] ?? []
      return { formSubmissions: page, pagination: { limit: 2, offset, total: pages.flat().length } }
    }
  }
}

function odoo(existing: string[] = []) {
  const tickets: Record<string, unknown>[] = []
  const partners: string[] = []
  return {
    tickets,
    partners,
    gateway: {
      async authenticate() {
        return 1
      },
      async listProcessedSubmissionIds() {
        return existing
      },
      async findTicketBySubmissionId() {
        return null
      },
      async findPartnerByEmail(email: string) {
        return partners.includes(email) ? 90 : null
      },
      async createPartner(values) {
        partners.push(values.email)
        return 90
      },
      async createTicket(values) {
        tickets.push({ ...values })
        return tickets.length
      },
      async findOrCreateTag() {
        return 11
      }
    } satisfies OdooGateway
  }
}

function alwaysLock(): SyncLock {
  return {
    async acquire() {
      return true
    },
    async release() {}
  }
}

function logger() {
  return createLogger({ write() {} })
}

describe('runSync', () => {
  it('scanne les pages, filtre form/date/doublons et compte le dry-run sans écrire', async () => {
    const wf = webflow([
      [
        submission('new', '2026-12-03T10:01:00Z'),
        submission('other', '2026-12-03T10:01:00Z', 'AVI Form')
      ],
      [submission('old', '2026-12-03T09:00:00Z'), submission('known', '2026-12-03T10:02:00Z')]
    ])
    const od = odoo(['known'])
    const summary = await runSync({
      config: config(),
      webflow: wf,
      odoo: od.gateway,
      logger: logger(),
      lock: alwaysLock(),
      sleep: async () => {}
    })

    expect(wf.calls).toBe(2)
    expect(summary).toMatchObject({
      read: 4,
      eligible: 1,
      created: 1,
      skippedExisting: 1,
      skippedFiltered: 1,
      errors: 0,
      dryRun: true
    })
    expect(od.tickets).toHaveLength(0)
  })

  it('crée partner et ticket avec team/tag/idempotence, puis ignore au second run', async () => {
    const item = submission('sub-1', '2026-12-03T10:01:00Z')
    const wf = webflow([[item]])
    const od = odoo()
    const deps = {
      config: config({ dryRun: false }),
      webflow: wf,
      odoo: od.gateway,
      logger: logger(),
      lock: alwaysLock(),
      sleep: async () => {}
    }

    const first = await runSync(deps)
    expect(first.created).toBe(1)
    expect(od.partners).toEqual(['sub-1@example.com'])
    expect(od.tickets[0]).toMatchObject({
      x_webflow_submission_id: 'sub-1',
      x_webflow_locale: 'fr',
      x_webflow_page: '/',
      partner_id: 90,
      team_id: 7,
      tag_ids: [[4, 11]]
    })

    od.gateway.listProcessedSubmissionIds = async () => ['sub-1']
    const second = await runSync(deps)
    expect(second.created).toBe(0)
    expect(second.skippedExisting).toBe(1)
    expect(od.tickets).toHaveLength(1)
  })

  it('continue après erreur sur une soumission et journalise sans données personnelles', async () => {
    const good = submission('good', '2026-12-03T10:01:00Z')
    const bad = submission('bad', '2026-12-03T09:59:00Z', 'Message Form', 'private@example.com')
    const od = odoo()
    let failNext = true
    const originalCreate = od.gateway.createTicket
    od.gateway.createTicket = async (values) => {
      if (failNext) {
        failNext = false
        throw new Error('database down private@example.com')
      }
      return originalCreate(values)
    }
    const entries: string[] = []
    const testLogger = createLogger({
      write(line) {
        entries.push(line)
      }
    })

    const summary = await runSync({
      config: config({ dryRun: false }),
      webflow: webflow([[bad, good]]),
      odoo: od.gateway,
      logger: testLogger,
      lock: alwaysLock(),
      sleep: async () => {}
    })

    expect(summary).toMatchObject({ created: 1, errors: 1 })
    expect(od.tickets).toHaveLength(1)
    expect(entries.join('\n')).toContain('sync.ticket.error')
    expect(entries.join('\n')).not.toContain('private@example.com')
  })

  it('retourne skipped sans appeler les APIs si verrou déjà pris', async () => {
    let odooCalled = false
    const od = odoo()
    od.gateway.authenticate = async () => {
      odooCalled = true
      return 1
    }
    const summary = await runSync({
      config: config(),
      webflow: webflow([[submission('x', '2026-12-03T10:01:00Z')]]),
      odoo: od.gateway,
      logger: logger(),
      lock: {
        async acquire() {
          return false
        },
        async release() {
          throw new Error('must not release')
        }
      },
      sleep: async () => {}
    })

    expect(summary.status).toBe('skipped')
    expect(odooCalled).toBe(false)
  })
})
