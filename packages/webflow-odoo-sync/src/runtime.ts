import { OdooClient } from './clients/odoo.js'
import { WebflowFormsClient } from './clients/webflow.js'
import { createLogger } from './logger.js'
import type { Logger, OdooGateway, SyncConfig, WebflowGateway } from './types.js'

export interface Runtime {
  config: SyncConfig
  logger: Logger
  webflow: WebflowGateway
  odoo: OdooGateway
}

export function createRuntime(config: SyncConfig): Runtime {
  return {
    config,
    logger: createLogger(process.stdout, [config.webflow.token, config.odoo.apiKey]),
    webflow: new WebflowFormsClient({
      siteId: config.webflow.siteId,
      token: config.webflow.token,
      baseUrl: config.webflow.apiBaseUrl,
      timeoutMs: config.odoo.timeoutMs
    }),
    odoo: new OdooClient({
      url: config.odoo.url,
      db: config.odoo.db,
      username: config.odoo.username,
      apiKey: config.odoo.apiKey,
      timeoutMs: config.odoo.timeoutMs
    })
  }
}
