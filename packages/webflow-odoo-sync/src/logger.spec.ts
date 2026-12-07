import { describe, expect, it } from 'vitest'

import { createLogger } from './logger.js'

function captureStream() {
  const chunks: string[] = []
  return {
    chunks,
    stream: {
      write(chunk: string) {
        chunks.push(chunk)
        return true
      }
    }
  }
}

describe('createLogger', () => {
  it('écrit une ligne JSON par événement', () => {
    const { chunks, stream } = captureStream()
    const logger = createLogger(stream)

    logger.info('sync_finished', { read: 3, created: 2 })

    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatch(/\n$/)
    const line = JSON.parse(chunks[0]) as Record<string, unknown>
    expect(line.level).toBe('info')
    expect(line.event).toBe('sync_finished')
    expect(line.read).toBe(3)
    expect(line.created).toBe(2)
    expect(typeof line.ts).toBe('string')
  })

  it('sérialise les erreurs sans pile ni secret', () => {
    const { chunks, stream } = captureStream()
    const secret = 'odoo-secret-key'
    const logger = createLogger(stream, [secret])

    logger.error('odoo_write_failed', new Error(`create failed with ${secret}`), {
      submissionId: '6321ca84df3949bfc6752327'
    })

    const line = JSON.parse(chunks[0]) as Record<string, unknown>
    expect(line.level).toBe('error')
    expect(line.event).toBe('odoo_write_failed')
    expect(line.errorMessage).toBe('create failed with [redacted]')
    expect(line.errorName).toBe('Error')
    expect(line.submissionId).toBe('6321ca84df3949bfc6752327')
    expect(chunks[0]).not.toContain(secret)
    expect(chunks[0]).not.toContain('stack')
  })

  it('masque les emails dans les erreurs techniques', () => {
    const { chunks, stream } = captureStream()
    const logger = createLogger(stream)

    logger.error('odoo_write_failed', new Error('failure for private@example.com'))

    expect(chunks[0]).toContain('[email-redacted]')
    expect(chunks[0]).not.toContain('private@example.com')
  })

  it('rédige les secrets présents dans les champs structurés', () => {
    const { chunks, stream } = captureStream()
    const logger = createLogger(stream, ['webflow-token'])

    logger.warn('webflow_retry', { detail: 'token webflow-token refusé' })

    expect(chunks[0]).not.toContain('webflow-token refusé')
    expect(chunks[0]).toContain('[redacted]')
  })
})
