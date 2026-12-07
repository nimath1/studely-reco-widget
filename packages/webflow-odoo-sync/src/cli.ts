import { loadConfig } from './config.js'
import { FileLock } from './sync/lock.js'
import { createLogger } from './logger.js'
import { OdooClient } from './clients/odoo.js'
import { runSync } from './sync/poller.js'
import type { Logger, SyncConfig, SyncSummary } from './types.js'
import { WebflowFormsClient } from './clients/webflow.js'

export type CliMode = 'once' | 'watch' | 'help'

export function parseCliArgs(argv: string[]): { mode: CliMode } {
  if (argv.includes('--help') || argv.includes('-h')) return { mode: 'help' }
  const unknown = argv.find((arg) => arg !== '--once' && arg !== '--watch')
  if (unknown) throw new Error(`option inconnue: ${unknown}`)
  if (argv.includes('--once') && argv.includes('--watch'))
    throw new Error('--once et --watch incompatibles')
  return { mode: argv.includes('--watch') ? 'watch' : 'once' }
}

export async function runOnce(config: SyncConfig, logger: Logger): Promise<SyncSummary> {
  const webflow = new WebflowFormsClient({
    siteId: config.webflow.siteId,
    token: config.webflow.token,
    baseUrl: config.webflow.apiBaseUrl,
    timeoutMs: config.odoo.timeoutMs
  })
  const odoo = new OdooClient({
    url: config.odoo.url,
    db: config.odoo.db,
    username: config.odoo.username,
    apiKey: config.odoo.apiKey,
    timeoutMs: config.odoo.timeoutMs
  })

  return runSync({
    config,
    webflow,
    odoo,
    logger,
    lock: new FileLock(config.lockPath, config.lockTtlMs)
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function usage(): string {
  return 'Usage: webflow-odoo-sync [--once|--watch|--help]'
}

async function watch(config: SyncConfig, logger: Logger): Promise<void> {
  for (;;) {
    try {
      await runOnce(config, logger)
    } catch (error) {
      logger.error('sync.run.error', error instanceof Error ? error : new Error('UnknownError'))
    }
    await sleep(config.pollIntervalMs)
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let mode: CliMode
  try {
    mode = parseCliArgs(argv).mode
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'arguments invalides'}\n`)
    process.stderr.write(`${usage()}\n`)
    return 2
  }
  if (mode === 'help') {
    process.stdout.write(`${usage()}\n`)
    return 0
  }

  const config = loadConfig()
  const logger = createLogger(process.stdout, [config.webflow.token, config.odoo.apiKey])
  if (mode === 'once') {
    await runOnce(config, logger)
    return 0
  }

  await watch(config, logger)
  return 0
}

const invokedDirectly =
  process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : 'fatal error'}\n`)
      process.exitCode = 1
    }
  )
}
