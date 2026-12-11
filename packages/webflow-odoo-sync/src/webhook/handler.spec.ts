import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { handleFormSubmissionWebhook } from './handler.js'
import { createLogger } from '../logger.js'
import type { OdooGateway, SyncConfig } from '../types.js'

const secret = 'webhook-secret'
const now = 1_700_000_000_000

function config(overrides: Partial<SyncConfig> = {}): SyncConfig {
  return {
    webflow: {
      token: 't',
      siteId: 's',
      apiBaseUrl: 'https://api.webflow.com',
      formNames: ['Message Form'],
      localeMap: { 'loc-en': 'en' },
      defaultLocale: 'fr',
      pageSize: 100,
      requestIntervalMs: 1000,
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
    startDate: new Date('2026-12-02T18:18:38Z'),
    startLookbackMs: 3_600_000,
    dryRun: false,
    pollIntervalMs: 300_000,
    lockPath: 'x',
    lockTtlMs: 60_000,
    ...overrides
  }
}

function odoo(existingTicket: number | null = null) {
  const tickets: Record<string, unknown>[] = []
  return {
    tickets,
    gateway: {
      async authenticate() {
        return 1
      },
      async listProcessedSubmissionIds() {
        return []
      },
      async findTicketBySubmissionId() {
        return existingTicket
      },
      async findPartnerByEmail() {
        return 90
      },
      async createPartner() {
        return 90
      },
      async createTicket(values) {
        tickets.push({ ...values })
        return 100 + tickets.length
      },
      async findOrCreateTag() {
        return 11
      }
    } satisfies OdooGateway
  }
}

function signedRequest(
  payload: unknown,
  ts = String(now)
): { rawBody: string; signature: string; timestamp: string } {
  const rawBody = JSON.stringify(payload)
  const signature = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex')
  return { rawBody, signature, timestamp: ts }
}

function formEvent(overrides: Record<string, unknown> = {}) {
  return {
    triggerType: 'form_submission',
    payload: {
      name: 'Message Form',
      siteId: 's',
      data: { firstname: 'Alice', Email: 'alice@example.com', Message: 'Bonjour' },
      submittedAt: '2026-12-09T10:00:00.000Z',
      id: 'submission-1',
      formId: 'form-1',
      localeId: 'loc-en',
      ...overrides
    }
  }
}

function logger() {
  return createLogger({ write() {} })
}

describe('handleFormSubmissionWebhook', () => {
  it('crée le ticket pour un événement signé valide', async () => {
    const od = odoo()
    const req = signedRequest(formEvent())
    const result = await handleFormSubmissionWebhook(
      { ...req, secret, nowMs: now + 1000 },
      { config: config(), odoo: od.gateway, logger: logger() }
    )

    expect(result).toMatchObject({ status: 200, outcome: 'created', submissionId: 'submission-1' })
    expect(od.tickets).toHaveLength(1)
    expect(od.tickets[0]).toMatchObject({
      x_webflow_submission_id: 'submission-1',
      x_webflow_locale: 'en',
      partner_id: 90
    })
  })

  it('authentifie Odoo avant le premier execute_kw', async () => {
    const od = odoo()
    const calls: string[] = []
    od.gateway.authenticate = async () => {
      calls.push('authenticate')
      return 1
    }
    od.gateway.findTicketBySubmissionId = async () => {
      calls.push('findTicket')
      return null
    }
    const req = signedRequest(formEvent())

    await handleFormSubmissionWebhook(
      { ...req, secret, nowMs: now + 1000 },
      { config: config(), odoo: od.gateway, logger: logger() }
    )

    expect(calls).toEqual(['authenticate', 'findTicket'])
  })

  it('rejette 401 une signature invalide sans toucher Odoo', async () => {
    const od = odoo()
    const req = signedRequest(formEvent())
    const result = await handleFormSubmissionWebhook(
      {
        rawBody: req.rawBody,
        signature: '0'.repeat(64),
        timestamp: req.timestamp,
        secret,
        nowMs: now
      },
      { config: config(), odoo: od.gateway, logger: logger() }
    )

    expect(result.status).toBe(401)
    expect(od.tickets).toHaveLength(0)
  })

  it('rejette 400 un corps non JSON ou un payload malformé', async () => {
    const od = odoo()
    const bad = signedRequestRaw('not-json')
    const result = await handleFormSubmissionWebhook(
      { ...bad, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )
    expect(result.status).toBe(400)

    const malformed = signedRequest({
      triggerType: 'form_submission',
      payload: { name: 'Message Form' }
    })
    const second = await handleFormSubmissionWebhook(
      { ...malformed, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )
    expect(second.status).toBe(400)
    expect(od.tickets).toHaveLength(0)
  })

  it('ignore avec 200 les forms hors liste et les autres triggerType', async () => {
    const od = odoo()
    const other = signedRequest(formEvent({ name: 'AVI Form' }))
    const result = await handleFormSubmissionWebhook(
      { ...other, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )
    expect(result).toMatchObject({ status: 200, outcome: 'ignored' })

    const wrongType = signedRequest({ triggerType: 'site_publish', payload: {} })
    const second = await handleFormSubmissionWebhook(
      { ...wrongType, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )
    expect(second).toMatchObject({ status: 200, outcome: 'ignored' })
    expect(od.tickets).toHaveLength(0)
  })

  it('ignore avec 200 un doublon déjà en base', async () => {
    const od = odoo(55)
    const req = signedRequest(formEvent())
    const result = await handleFormSubmissionWebhook(
      { ...req, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )

    expect(result).toMatchObject({ status: 200, outcome: 'duplicate' })
    expect(od.tickets).toHaveLength(0)
  })

  it('répond 500 si Odoo échoue pour que Webflow réessaie', async () => {
    const od = odoo()
    od.gateway.findTicketBySubmissionId = async () => {
      throw new Error('odoo down')
    }
    const req = signedRequest(formEvent())
    const result = await handleFormSubmissionWebhook(
      { ...req, secret, nowMs: now },
      { config: config(), odoo: od.gateway, logger: logger() }
    )

    expect(result.status).toBe(500)
    expect(od.tickets).toHaveLength(0)
  })
})

function signedRequestRaw(rawBody: string): {
  rawBody: string
  signature: string
  timestamp: string
} {
  const ts = String(now)
  const signature = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex')
  return { rawBody, signature, timestamp: ts }
}

describe('filtre source', () => {
  it.each([
    {
      label: 'ignore une soumission hors liste de hostnames',
      source: 'studely.webflow.io',
      outcome: 'ignored',
      tickets: 0
    },
    {
      label: 'crée le ticket pour un hostname accepté',
      source: 'studely.com',
      outcome: 'created',
      tickets: 1
    },
    {
      label: 'accepte un lien complet en extrayant le hostname',
      source: 'https://studely.com/fr/contactez-nous',
      outcome: 'created',
      tickets: 1
    },
    {
      label: 'rejette un lien complet staging',
      source: 'https://studely.webflow.io/fr/contact',
      outcome: 'ignored',
      tickets: 0
    }
  ])('$label', async ({ source, outcome, tickets }) => {
    const od = odoo()
    const req = signedRequest(
      formEvent({ data: { firstname: 'A', Email: 'a@example.com', Source: source } })
    )
    const cfg = config()
    cfg.webflow.sourceFilter = ['studely.com']
    const result = await handleFormSubmissionWebhook(
      { ...req, secret, nowMs: now + 1000 },
      { config: cfg, odoo: od.gateway, logger: logger() }
    )

    expect(result).toMatchObject({ status: 200, outcome })
    expect(od.tickets).toHaveLength(tickets)
  })
})
