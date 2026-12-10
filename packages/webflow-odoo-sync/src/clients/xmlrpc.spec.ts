import { describe, expect, it, vi } from 'vitest'

import { callXmlRpc, serializeXmlRpcValue, XmlRpcFaultError } from './xmlrpc.js'

describe('serializeXmlRpcValue', () => {
  it('sérialise scalaires, structs et arrays avec échappement XML', () => {
    const xml = serializeXmlRpcValue({
      text: '<tom & "jerry">',
      truth: true,
      int: 3,
      float: 1.5,
      nested: [false, 'x']
    })

    expect(xml).toContain(
      '<name>text</name><value><string>&lt;tom &amp; &quot;jerry&quot;&gt;</string></value>'
    )
    expect(xml).toContain('<name>truth</name><value><boolean>1</boolean></value>')
    expect(xml).toContain('<name>int</name><value><int>3</int></value>')
    expect(xml).toContain('<name>float</name><value><double>1.5</double></value>')
    expect(xml).toContain(
      '<array><data><value><boolean>0</boolean></value><value><string>x</string></value></data></array>'
    )
  })

  it('rejette null et undefined hors sémantique XML-RPC utilisée', () => {
    expect(() => serializeXmlRpcValue(null as never)).toThrow('null')
    expect(() => serializeXmlRpcValue(undefined as never)).toThrow('undefined')
  })
})

describe('callXmlRpc', () => {
  it('poste un appel et parse une réponse struct/array imbriquée', async () => {
    let body = ''
    const result = await callXmlRpc<unknown>(
      'https://odoo.test/xmlrpc/2/object',
      'execute_kw',
      ['db', 2, 'key'],
      {
        timeoutMs: 1000,
        fetchFn: async (_url, init) => {
          body = String(init?.body as string)
          return new Response(
            `<?xml version="1.0"?><methodResponse><params><param><value><struct><member><name>ids</name><value><array><data><value><int>1</int></value><value><int>2</int></value></data></array></value></member><member><name>ok</name><value><boolean>1</boolean></value></member></struct></value></param></params></methodResponse>`,
            { status: 200, headers: { 'content-type': 'text/xml' } }
          )
        }
      }
    )

    expect(body).toContain('<methodName>execute_kw</methodName>')
    expect(body).toContain('<string>db</string>')
    expect(body).not.toContain('undefined')
    expect(result).toEqual({ ids: [1, 2], ok: true })
  })

  it('parse les strings simples et lève une fault XML-RPC', async () => {
    await expect(
      callXmlRpc('https://odoo.test/x', 'test', [], {
        fetchFn: async () =>
          new Response(
            '<methodResponse><fault><value><struct><member><name>faultCode</name><value><int>4</int></value></member><member><name>faultString</name><value><string>bad access</string></value></member></struct></value></fault></methodResponse>'
          )
      })
    ).rejects.toMatchObject({ name: 'XmlRpcFaultError', faultCode: 4, message: 'bad access' })

    await expect(
      callXmlRpc('https://odoo.test/x', 'test', [], {
        fetchFn: async () =>
          new Response(
            '<methodResponse><params><param><value><string>ok</string></value></param></params></methodResponse>'
          )
      })
    ).resolves.toBe('ok')
  })

  it('rejette une réponse HTTP invalide sans inclure la clé', async () => {
    const error = await callXmlRpc('https://odoo.test/x', 'test', ['secret-key'], {
      fetchFn: async () => new Response('broken', { status: 500 })
    }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).not.toContain('secret-key')
  })
})

describe('XmlRpcFaultError', () => {
  it('porte le code fault', () => {
    expect(new XmlRpcFaultError(7, 'x').faultCode).toBe(7)
  })
})

describe('callXmlRpc retry 429', () => {
  it('retente avec backoff après un 429 puis réussit', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const promise = callXmlRpc<unknown>('https://odoo.test/xmlrpc/2/object', 'execute_kw', [], {
        timeoutMs: 1000,
        fetchFn: async () => {
          calls += 1
          if (calls < 3) return new Response('throttled', { status: 429 })
          return new Response(
            `<?xml version="1.0"?><methodResponse><params><param><value><int>7</int></value></param></params></methodResponse>`,
            { status: 200 }
          )
        }
      })
      await vi.advanceTimersByTimeAsync(4000)
      const result = await promise
      expect(calls).toBe(3)
      expect(result).toBe(7)
    } finally {
      vi.useRealTimers()
    }
  })

  it('échoue en HTTP 429 après épuisement des tentatives', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const promise = callXmlRpc<unknown>('https://odoo.test/xmlrpc/2/object', 'execute_kw', [], {
        timeoutMs: 1000,
        fetchFn: async () => {
          calls += 1
          return new Response('throttled', { status: 429 })
        }
      })
      const assertion = expect(promise).rejects.toThrow('XML-RPC HTTP 429')
      await vi.advanceTimersByTimeAsync(20000)
      await assertion
      expect(calls).toBe(5)
    } finally {
      vi.useRealTimers()
    }
  })
})
