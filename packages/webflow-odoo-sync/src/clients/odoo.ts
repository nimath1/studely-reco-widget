import type { OdooGateway, OdooTicketValues, PartnerInput, XmlRpcValue } from '../types.js'
import { callXmlRpc } from './xmlrpc.js'

export type XmlRpcCaller = (
  url: string,
  method: string,
  params: XmlRpcValue[],
  options?: { timeoutMs?: number }
) => Promise<unknown>

export interface OdooClientConfig {
  url: string
  db: string
  username: string
  apiKey: string
  timeoutMs: number
}

function idFromCreate(value: unknown, model: string): number {
  const id: unknown = Array.isArray(value) ? (value as unknown[])[0] : value
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1)
    throw new Error(`Odoo ${model}: id créé invalide`)
  return id
}

export class OdooClient implements OdooGateway {
  private uid: number | undefined
  private readonly tagIds = new Map<string, number>()

  constructor(
    private readonly config: OdooClientConfig,
    private readonly rpc: XmlRpcCaller = callXmlRpc
  ) {}

  async authenticate(): Promise<number> {
    const value = await this.rpc(
      this.endpoint('common'),
      'authenticate',
      [this.config.db, this.config.username, this.config.apiKey, {}],
      { timeoutMs: this.config.timeoutMs }
    )
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
      throw new Error('Odoo authentification refusée')
    this.uid = value
    return value
  }

  async listProcessedSubmissionIds(limit: number): Promise<string[]> {
    const rows = await this.executeKw(
      'helpdesk.ticket',
      'search_read',
      [[['x_webflow_submission_id', '!=', false]]],
      {
        fields: ['x_webflow_submission_id'],
        limit
      }
    )
    if (!Array.isArray(rows)) throw new Error('Odoo search_read tickets: réponse invalide')
    return rows
      .map((row) =>
        row && typeof row === 'object'
          ? (row as Record<string, unknown>).x_webflow_submission_id
          : undefined
      )
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  }

  async findTicketBySubmissionId(submissionId: string): Promise<number | null> {
    const rows = await this.executeKw(
      'helpdesk.ticket',
      'search_read',
      [[['x_webflow_submission_id', '=', submissionId]]],
      { fields: ['id'], limit: 1 }
    )
    if (!Array.isArray(rows)) throw new Error('Odoo search_read ticket: réponse invalide')
    const id =
      rows[0] && typeof rows[0] === 'object' ? (rows[0] as Record<string, unknown>).id : undefined
    return typeof id === 'number' ? id : null
  }

  async findPartnerByEmail(email: string): Promise<number | null> {
    const rows = await this.executeKw(
      'res.partner',
      'search_read',
      [[['email', '=ilike', email]]],
      {
        fields: ['id'],
        limit: 1
      }
    )
    if (!Array.isArray(rows)) throw new Error('Odoo search_read partner: réponse invalide')
    const id =
      rows[0] && typeof rows[0] === 'object' ? (rows[0] as Record<string, unknown>).id : undefined
    return typeof id === 'number' ? id : null
  }

  async createPartner(values: PartnerInput): Promise<number> {
    return idFromCreate(
      await this.executeKw('res.partner', 'create', [{ ...values }]),
      'res.partner'
    )
  }

  async createTicket(values: OdooTicketValues): Promise<number> {
    return idFromCreate(
      await this.executeKw('helpdesk.ticket', 'create', [{ ...values }]),
      'helpdesk.ticket'
    )
  }

  async findOrCreateTag(name: string): Promise<number> {
    const cached = this.tagIds.get(name)
    if (cached) return cached
    const rows = await this.executeKw('helpdesk.tag', 'search_read', [[['name', '=', name]]], {
      fields: ['id'],
      limit: 1
    })
    if (!Array.isArray(rows)) throw new Error('Odoo search_read tag: réponse invalide')
    const found =
      rows[0] && typeof rows[0] === 'object' ? (rows[0] as Record<string, unknown>).id : undefined
    const id =
      typeof found === 'number'
        ? found
        : idFromCreate(await this.executeKw('helpdesk.tag', 'create', [{ name }]), 'helpdesk.tag')
    this.tagIds.set(name, id)
    return id
  }

  private endpoint(service: 'common' | 'object'): string {
    return `${this.config.url}/xmlrpc/2/${service}`
  }

  private requiredUid(): number {
    if (!this.uid) throw new Error('Odoo authenticate requis avant execute_kw')
    return this.uid
  }

  private async executeKw(
    model: string,
    method: string,
    args: XmlRpcValue[],
    kwargs: Record<string, XmlRpcValue> = {}
  ): Promise<unknown> {
    return this.rpc(
      this.endpoint('object'),
      'execute_kw',
      [this.config.db, this.requiredUid(), this.config.apiKey, model, method, args, kwargs],
      { timeoutMs: this.config.timeoutMs }
    )
  }
}
