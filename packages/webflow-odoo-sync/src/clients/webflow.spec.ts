import { describe, expect, it } from 'vitest'

import { WebflowFormsClient } from './webflow.js'

const config = {
  siteId: 'site 1',
  token: 'token-secret',
  baseUrl: 'https://api.webflow.test/',
  timeoutMs: 1000
}

describe('WebflowFormsClient', () => {
  it('appelle la pagination v2 avec bearer token et parse les soumissions', async () => {
    let request: { url: string; init: RequestInit | undefined } | undefined
    const client = new WebflowFormsClient(config, async (url, init) => {
      request = { url: (url as URL).href, init }
      return new Response(
        JSON.stringify({
          formSubmissions: [
            {
              id: 'sub-1',
              displayName: 'Message Form',
              dateSubmitted: '2026-12-03T10:00:00.000Z',
              formResponse: { Email: 'a@example.com' },
              localeId: null,
              publishedPath: '/'
            }
          ],
          pagination: { limit: 100, offset: 200, total: 201 }
        })
      )
    })

    await expect(client.listSubmissions({ offset: 200, limit: 100 })).resolves.toEqual({
      formSubmissions: [
        {
          id: 'sub-1',
          displayName: 'Message Form',
          dateSubmitted: '2026-12-03T10:00:00.000Z',
          formResponse: { Email: 'a@example.com' },
          localeId: null,
          publishedPath: '/'
        }
      ],
      pagination: { limit: 100, offset: 200, total: 201 }
    })
    expect(request?.url).toBe(
      'https://api.webflow.test/v2/sites/site%201/form_submissions?limit=100&offset=200'
    )
    expect((request?.init?.headers as Record<string, string>).authorization).toBe(
      'Bearer token-secret'
    )
  })

  it('accepte publishedPath null retourné par Webflow', async () => {
    const client = new WebflowFormsClient(
      config,
      async () =>
        new Response(
          JSON.stringify({
            formSubmissions: [
              {
                id: 'sub-1',
                displayName: 'Message Form',
                dateSubmitted: '2026-12-03T10:00:00.000Z',
                formResponse: {},
                publishedPath: null
              }
            ]
          })
        )
    )

    await expect(client.listSubmissions({ offset: 0, limit: 100 })).resolves.toMatchObject({
      formSubmissions: [{ id: 'sub-1', publishedPath: null }]
    })
  })

  it('rejette HTTP invalide sans exposer token', async () => {
    const client = new WebflowFormsClient(
      config,
      async () => new Response('token-secret broken', { status: 401 })
    )
    const error = await client
      .listSubmissions({ offset: 0, limit: 100 })
      .catch((caught: unknown) => caught)
    expect((error as Error).message).toContain('401')
    expect((error as Error).message).not.toContain('token-secret')
  })

  it('valide strictement la forme minimale', async () => {
    const client = new WebflowFormsClient(
      config,
      async () => new Response(JSON.stringify({ formSubmissions: [{ id: 3 }] }))
    )
    await expect(client.listSubmissions({ offset: 0, limit: 100 })).rejects.toThrow('invalide')
  })
})
