import { describe, expect, it } from 'vitest'

import { loadConfig } from './config.js'

const requiredEnv = {
  WEBFLOW_TOKEN: 'webflow-token',
  ODOO_URL: 'https://studely.odoo.com',
  ODOO_DB: 'studely',
  ODOO_USERNAME: 'webflow-integration@studely.com',
  ODOO_API_KEY: 'odoo-api-key',
  ODOO_TEAM_ID: '7',
  ODOO_TAG_NAME: 'Site web'
}

describe('loadConfig', () => {
  it('charge les valeurs requises et les défauts de la spec', () => {
    const config = loadConfig(requiredEnv)

    expect(config.webflow.siteId).toBe('68eaae26b2ec514e9b948550')
    expect(config.webflow.formNames).toEqual(['Message Form'])
    expect(config.webflow.defaultLocale).toBe('fr')
    expect(config.webflow.pageSize).toBe(100)
    expect(config.webflow.requestIntervalMs).toBe(1000)
    expect(config.odoo.teamId).toBe(7)
    expect(config.odoo.tagName).toBe('Site web')
    expect(config.startDate.toISOString()).toBe('2026-12-02T18:18:38.000Z')
    expect(config.startLookbackMs).toBe(3_600_000)
    expect(config.pollIntervalMs).toBe(300_000)
    expect(config.dryRun).toBe(false)
  })

  it('rejette chaque variable requise absente', () => {
    for (const key of Object.keys(requiredEnv).filter((k) => k !== 'ODOO_TAG_NAME')) {
      const env = { ...requiredEnv, [key]: '' }

      expect(() => loadConfig(env), key).toThrow(`${key} requis`)
    }
  })

  it('rejette une URL Odoo non HTTPS hors localhost', () => {
    const localHttpUrl = ['http', 'localhost:8069'].join('://')
    const insecureHttpUrl = ['http', 'studely.odoo.com'].join('://')

    expect(() => loadConfig({ ...requiredEnv, ODOO_URL: 'https://studely.odoo.com' })).not.toThrow()
    expect(() => loadConfig({ ...requiredEnv, ODOO_URL: localHttpUrl })).not.toThrow()
    expect(() => loadConfig({ ...requiredEnv, ODOO_URL: insecureHttpUrl })).toThrow('ODOO_URL')
  })

  it('parse la liste des forms en retirant les espaces', () => {
    const config = loadConfig({
      ...requiredEnv,
      WEBFLOW_FORM_NAMES: ' Message Form, AVI Form ,Partnership Form '
    })

    expect(config.webflow.formNames).toEqual(['Message Form', 'AVI Form', 'Partnership Form'])
  })

  it('parse la table locale Webflow en JSON objet', () => {
    const config = loadConfig({
      ...requiredEnv,
      WEBFLOW_LOCALE_MAP: '{"68fb2651ab8":"fr","68fb265144a6":"en"}'
    })

    expect(config.webflow.localeMap).toEqual({
      '68fb2651ab8': 'fr',
      '68fb265144a6': 'en'
    })
  })

  it('rejette une table locale JSON invalide', () => {
    expect(() => loadConfig({ ...requiredEnv, WEBFLOW_LOCALE_MAP: '{broken' })).toThrow(
      'WEBFLOW_LOCALE_MAP'
    )
  })

  it('rejette une START_DATE invalide', () => {
    expect(() => loadConfig({ ...requiredEnv, START_DATE: '2 décembre' })).toThrow('START_DATE')
  })

  it('parse DRY_RUN et les entiers positifs', () => {
    const config = loadConfig({
      ...requiredEnv,
      DRY_RUN: 'true',
      POLL_INTERVAL_MS: '60000',
      WEBFLOW_PAGE_SIZE: '50',
      ODOO_KNOWN_IDS_LIMIT: '100'
    })

    expect(config.dryRun).toBe(true)
    expect(config.pollIntervalMs).toBe(60_000)
    expect(config.webflow.pageSize).toBe(50)
    expect(config.odoo.knownIdsLimit).toBe(100)
    expect(() => loadConfig({ ...requiredEnv, ODOO_TEAM_ID: '0' })).toThrow('ODOO_TEAM_ID')
    expect(() => loadConfig({ ...requiredEnv, WEBFLOW_PAGE_SIZE: '101' })).toThrow(
      'WEBFLOW_PAGE_SIZE'
    )
  })
})
