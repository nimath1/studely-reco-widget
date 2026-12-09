import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { verifyWebflowSignature } from './verify.js'

const secret = 'webhook-secret'
const body = '{"triggerType":"form_submission"}'
const timestamp = '1700000000000'

function sign(ts: string, raw: string): string {
  return createHmac('sha256', secret).update(`${ts}:${raw}`).digest('hex')
}

describe('verifyWebflowSignature', () => {
  it('accepte une signature valide et récente', () => {
    const now = Number(timestamp) + 60_000
    expect(verifyWebflowSignature(secret, timestamp, body, sign(timestamp, body), now)).toBe(true)
  })

  it('rejette une signature calculée avec un autre secret', () => {
    const wrong = createHmac('sha256', 'autre').update(`${timestamp}:${body}`).digest('hex')
    expect(verifyWebflowSignature(secret, timestamp, body, wrong, Number(timestamp))).toBe(false)
  })

  it('rejette une signature valide mais sur un corps modifié', () => {
    expect(
      verifyWebflowSignature(secret, timestamp, '{"a":1}', sign(timestamp, body), Number(timestamp))
    ).toBe(false)
  })

  it('rejette un timestamp plus vieux que 5 minutes', () => {
    const now = Number(timestamp) + 300_001
    expect(verifyWebflowSignature(secret, timestamp, body, sign(timestamp, body), now)).toBe(false)
  })

  it('rejette les entrées manquantes ou malformées', () => {
    const now = Number(timestamp)
    expect(verifyWebflowSignature(secret, '', body, sign(timestamp, body), now)).toBe(false)
    expect(verifyWebflowSignature(secret, 'abc', body, 'x', now)).toBe(false)
    expect(verifyWebflowSignature(secret, timestamp, body, '', now)).toBe(false)
    expect(verifyWebflowSignature(secret, timestamp, body, 'pas-hex', now)).toBe(false)
  })

  it('rejette un timestamp dans le futur au-delà de la tolérance', () => {
    const now = Number(timestamp) - 300_001
    expect(verifyWebflowSignature(secret, timestamp, body, sign(timestamp, body), now)).toBe(false)
  })
})
