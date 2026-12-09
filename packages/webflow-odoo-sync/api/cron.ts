import type { IncomingMessage, ServerResponse } from 'node:http'

import { loadConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { runSync } from '../src/sync/poller.js'
import { FileLock } from '../src/sync/lock.js'

export default async function cronHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const authHeader = req.headers.authorization
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'unauthorized' }))
    return
  }

  const syncConfig = loadConfig()
  const runtime = createRuntime(syncConfig)
  const summary = await runSync({
    config: syncConfig,
    webflow: runtime.webflow,
    odoo: runtime.odoo,
    logger: runtime.logger,
    lock: new FileLock(syncConfig.lockPath, syncConfig.lockTtlMs)
  })

  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(summary))
}
