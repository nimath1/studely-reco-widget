import { createHmac, timingSafeEqual } from 'node:crypto'

const DEFAULT_MAX_AGE_MS = 300_000

export function verifyWebflowSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
  signature: string,
  nowMs: number,
  maxAgeMs = DEFAULT_MAX_AGE_MS
): boolean {
  if (!secret || !timestamp || !signature || !/^[0-9a-f]{64}$/.test(signature)) return false
  const sentAt = Number.parseInt(timestamp, 10)
  if (!Number.isFinite(sentAt)) return false
  if (Math.abs(nowMs - sentAt) > maxAgeMs) return false

  const expected = createHmac('sha256', secret).update(`${timestamp}:${rawBody}`).digest('hex')
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'))
}
