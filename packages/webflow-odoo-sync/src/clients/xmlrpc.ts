import { SaxesParser } from 'saxes'

import type { XmlRpcValue } from '../types.js'
import { fetchHttp, type FetchLike } from './http.js'

export class XmlRpcFaultError extends Error {
  constructor(
    public readonly faultCode: number,
    message: string
  ) {
    super(message)
    this.name = 'XmlRpcFaultError'
  }
}

interface XmlNode {
  name: string
  children: XmlNode[]
  text: string
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function serializeXmlRpcValue(value: XmlRpcValue): string {
  if (value === null) throw new TypeError('null non supporté en XML-RPC')
  if (value === undefined) throw new TypeError('undefined non supporté en XML-RPC')
  if (typeof value === 'string') return `<value><string>${escapeXml(value)}</string></value>`
  if (typeof value === 'boolean') return `<value><boolean>${value ? 1 : 0}</boolean></value>`
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('nombre non fini non supporté en XML-RPC')
    return Number.isInteger(value)
      ? `<value><int>${value}</int></value>`
      : `<value><double>${value}</double></value>`
  }
  if (Array.isArray(value))
    return `<value><array><data>${value.map(serializeXmlRpcValue).join('')}</data></array></value>`

  const members = Object.entries(value)
    .map(
      ([key, member]) =>
        `<member><name>${escapeXml(key)}</name>${serializeXmlRpcValue(member)}</member>`
    )
    .join('')
  return `<value><struct>${members}</struct></value>`
}

function parseXml(xml: string): XmlNode {
  const parser = new SaxesParser()
  const stack: XmlNode[] = []
  let root: XmlNode | undefined
  let parseError: Error | undefined

  parser.on('error', (error) => {
    parseError = error
  })
  parser.on('opentag', (tag) => {
    stack.push({ name: tag.name, children: [], text: '' })
  })
  parser.on('text', (text) => {
    const current = stack.at(-1)
    if (current) current.text += text
  })
  parser.on('cdata', (text) => {
    const current = stack.at(-1)
    if (current) current.text += text
  })
  parser.on('closetag', () => {
    const node = stack.pop()
    if (!node) return
    const parent = stack.at(-1)
    if (parent) parent.children.push(node)
    else root = node
  })

  parser.write(xml).close()
  if (parseError) throw new Error(`XML-RPC XML invalide: ${parseError.message}`)
  if (!root || stack.length > 0) throw new Error('XML-RPC XML invalide')
  return root
}

function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((candidate) => candidate.name === name)
}

function children(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((candidate) => candidate.name === name)
}

function numberValue(node: XmlNode, kind: 'int' | 'double'): number {
  const value = kind === 'int' ? Number.parseInt(node.text.trim(), 10) : Number(node.text.trim())
  if (!Number.isFinite(value)) throw new Error(`XML-RPC ${kind} invalide`)
  return value
}

function parseScalar(typed: XmlNode): XmlRpcValue | undefined {
  if (typed.name === 'string') return typed.text
  if (typed.name === 'int' || typed.name === 'i4') return numberValue(typed, 'int')
  if (typed.name === 'double') return numberValue(typed, 'double')
  if (typed.name !== 'boolean') return undefined
  const raw = typed.text.trim()
  if (raw !== '0' && raw !== '1') throw new Error('XML-RPC boolean invalide')
  return raw === '1'
}

function parseStruct(typed: XmlNode): Record<string, XmlRpcValue> {
  const result: Record<string, XmlRpcValue> = {}
  for (const member of children(typed, 'member')) {
    const name = child(member, 'name')?.text
    const value = child(member, 'value')
    if (!name || !value) throw new Error('XML-RPC struct member invalide')
    result[name] = parseValue(value)
  }
  return result
}

function parseValue(node: XmlNode): XmlRpcValue {
  const typed = node.children[0]
  if (!typed) return node.text
  const scalar = parseScalar(typed)
  if (scalar !== undefined) return scalar
  if (typed.name === 'array') {
    const data = child(typed, 'data')
    if (!data) throw new Error('XML-RPC array sans data')
    return children(data, 'value').map(parseValue)
  }
  if (typed.name === 'struct') return parseStruct(typed)
  throw new Error(`XML-RPC type non supporté: ${typed.name}`)
}

function throwFault(fault: XmlNode): never {
  const value = child(fault, 'value')
  const parsed = value ? parseValue(value) : {}
  if (typeof parsed === 'object' && !Array.isArray(parsed)) {
    const faultString =
      typeof parsed.faultString === 'string' ? parsed.faultString : 'XML-RPC fault'
    const faultCode = typeof parsed.faultCode === 'number' ? parsed.faultCode : 0
    throw new XmlRpcFaultError(faultCode, faultString)
  }
  throw new XmlRpcFaultError(0, 'XML-RPC fault')
}

function parseMethodResponse(xml: string): XmlRpcValue {
  const root = parseXml(xml)
  if (root.name !== 'methodResponse') throw new Error('XML-RPC methodResponse attendu')

  const fault = child(root, 'fault')
  if (fault) throwFault(fault)

  const params = child(root, 'params')
  const param = params ? child(params, 'param') : undefined
  const value = param ? child(param, 'value') : undefined
  if (!value) throw new Error('XML-RPC réponse sans valeur')
  return parseValue(value)
}

export async function callXmlRpc<T = XmlRpcValue>(
  url: string,
  method: string,
  params: XmlRpcValue[],
  options: { timeoutMs?: number; fetchFn?: FetchLike } = {}
): Promise<T> {
  const fetchFn = options.fetchFn ?? fetchHttp
  const body = `<?xml version="1.0" encoding="UTF-8"?><methodCall><methodName>${escapeXml(method)}</methodName><params>${params
    .map((param) => `<param>${serializeXmlRpcValue(param)}</param>`)
    .join('')}</params></methodCall>`
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'content-type': 'text/xml; charset=utf-8',
      accept: 'text/xml'
    },
    body
  }

  // Odoo Online retourne 429 sous rate limit : backoff exponentiel borne.
  // Max ~30 s d attente cumulee, compatible avec le timeout serverless.
  let attempt = 0
  for (;;) {
    const response = await fetchFn(url, {
      ...init,
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000)
    })
    if (response.status !== 429 || attempt >= 4) {
      if (!response.ok) throw new Error(`XML-RPC HTTP ${response.status}`)
      return parseMethodResponse(await response.text()) as T
    }
    await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt))
    attempt += 1
  }
}
