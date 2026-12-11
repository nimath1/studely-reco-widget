import { describe, expect, it } from 'vitest'

import { OdooClient, type XmlRpcCaller } from './odoo.js'
import type { XmlRpcValue } from '../types.js'

const config = {
  url: 'https://studely.odoo.com',
  db: 'studely',
  username: 'integration@example.com',
  apiKey: 'api-key',
  timeoutMs: 1000
}

interface Call {
  url: string
  method: string
  params: XmlRpcValue[]
}

function rpcReturning(values: unknown[]) {
  const calls: Call[] = []
  const rpc: XmlRpcCaller = async (url, method, params) => {
    calls.push({ url, method, params })
    return values.shift()
  }
  return { calls, rpc }
}

describe('OdooClient', () => {
  it('authentifie sur common et refuse false', async () => {
    const { calls, rpc } = rpcReturning([42])
    const client = new OdooClient(config, rpc)

    await expect(client.authenticate()).resolves.toBe(42)
    expect(calls[0]).toMatchObject({
      url: 'https://studely.odoo.com/xmlrpc/2/common',
      method: 'authenticate',
      params: ['studely', 'integration@example.com', 'api-key', {}]
    })

    const bad = new OdooClient(config, async () => false)
    await expect(bad.authenticate()).rejects.toThrow('authentification')
  })

  it('liste les ids Webflow déjà traités avec le domaine idempotence', async () => {
    const rows = [{ x_webflow_submission_id: 'sub-1' }, { x_webflow_submission_id: 'sub-2' }, {}]
    const { calls, rpc } = rpcReturning([1, rows])
    const client = new OdooClient(config, rpc)

    await client.authenticate()
    await expect(client.listProcessedSubmissionIds(5000)).resolves.toEqual(['sub-1', 'sub-2'])
    expect(calls[1]).toMatchObject({
      url: 'https://studely.odoo.com/xmlrpc/2/object',
      method: 'execute_kw'
    })
    expect(calls[1].params.slice(0, 5)).toEqual([
      'studely',
      1,
      'api-key',
      'helpdesk.ticket',
      'search_read'
    ])
    expect(calls[1].params[5]).toEqual([[['x_webflow_submission_id', '!=', false]]])
    expect(calls[1].params[6]).toMatchObject({ fields: ['x_webflow_submission_id'], limit: 5000 })
  })

  it('cherche un partner par email ilike et retourne null si absent', async () => {
    const { calls, rpc } = rpcReturning([1, [{ id: 9 }]])
    const client = new OdooClient(config, rpc)

    await client.authenticate()
    await expect(client.findPartnerByEmail('a@example.com')).resolves.toBe(9)
    expect(calls[1].params[3]).toBe('res.partner')
    expect(calls[1].params[5]).toEqual([[['email', '=ilike', 'a@example.com']]])
    expect(calls[1].params[6]).toMatchObject({ fields: ['id'], limit: 1 })

    const missing = new OdooClient(config, async () => [])
    ;(missing as unknown as { uid: number }).uid = 1
    await expect(missing.findPartnerByEmail('x@example.com')).resolves.toBeNull()
  })

  it('crée partner et ticket en retournant leur id numérique', async () => {
    const { calls, rpc } = rpcReturning([1, 33, 44])
    const client = new OdooClient(config, rpc)

    await client.authenticate()
    await expect(
      client.createPartner({ name: 'Alice', email: 'a@example.com', phone: '1' })
    ).resolves.toBe(33)
    await expect(
      client.createTicket({
        name: 't',
        description: 'd',
        partner_name: 'Alice',
        partner_email: 'a@example.com',
        partner_phone: '1',
        x_webflow_submission_id: 's',
        x_webflow_page: '/',
        x_webflow_locale: 'fr',
        team_id: 7,
        tag_ids: [[4, 11]]
      })
    ).resolves.toBe(44)

    expect(calls[1].params[3]).toBe('res.partner')
    expect(calls[1].params[4]).toBe('create')
    expect(calls[2].params[3]).toBe('helpdesk.ticket')
    expect((calls[2].params[5] as unknown[])[0]).toMatchObject({ team_id: 7, tag_ids: [[4, 11]] })
  })

  it('accepte un id créé renvoyé en liste par les versions Odoo multi-create', async () => {
    const client = new OdooClient(config, async () => [55])
    ;(client as unknown as { uid: number }).uid = 1
    await expect(
      client.createPartner({ name: 'A', email: 'a@example.com', phone: '' })
    ).resolves.toBe(55)
  })

  it('trouve ou crée le tag et cache le résultat', async () => {
    const found = rpcReturning([1, [{ id: 11 }]])
    const clientFound = new OdooClient(config, found.rpc)

    await clientFound.authenticate()
    await expect(clientFound.findOrCreateTag('Site web')).resolves.toBe(11)
    expect(found.calls[1].params[3]).toBe('helpdesk.tag')
    expect(found.calls[1].params[4]).toBe('search_read')

    const created = rpcReturning([1, [], 12])
    const clientCreated = new OdooClient(config, created.rpc)

    await clientCreated.authenticate()
    await expect(clientCreated.findOrCreateTag('Site web')).resolves.toBe(12)
    expect(created.calls[2].params[4]).toBe('create')

    await expect(clientCreated.findOrCreateTag('Site web')).resolves.toBe(12)
    expect(created.calls).toHaveLength(3)
  })
})
