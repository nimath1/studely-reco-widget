import type { IncomingMessage, ServerResponse } from 'node:http'

import { loadConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { handleFormSubmissionWebhook } from '../src/webhook/handler.js'

export const config = { api: { bodyParser: false } }

function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function respond(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

export default async function webhookHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'method_not_allowed' })
    return
  }

  const syncConfig = loadConfig()
  if (!syncConfig.webhookSecret) {
    respond(res, 500, { error: 'webhook_secret_missing' })
    return
  }

  const rawBody = await readRawBody(req)
  const runtime = createRuntime(syncConfig)

  const result = await handleFormSubmissionWebhook(
    {
      rawBody,
      signature: req.headers['x-webflow-signature'] as string | undefined,
      timestamp: req.headers['x-webflow-timestamp'] as string | undefined,
      secret: syncConfig.webhookSecret,
      nowMs: Date.now()
    },
    { config: syncConfig, odoo: runtime.odoo, logger: runtime.logger }
  )

  respond(res, result.status, { outcome: result.outcome, submissionId: result.submissionId })
}
