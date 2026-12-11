#!/usr/bin/env node
// Crée les champs custom x_webflow_* sur helpdesk.ticket si absents.
// Équivalent automatisé de la configuration Studio manuelle, à lancer une fois par instance.
// Prérequis : compte avec droits d'administration technique (création de champs = Administration/Settings).
// Usage : ODOO_URL=https://studely.odoo.com ODOO_DB=studely ODOO_USERNAME=admin@x.com ODOO_API_KEY=xxx node scripts/setup-odoo.mjs

const { ODOO_URL, ODOO_DB, ODOO_USERNAME, ODOO_API_KEY } = process.env
if (!ODOO_URL || !ODOO_DB || !ODOO_USERNAME || !ODOO_API_KEY) {
  console.error('ODOO_URL, ODOO_DB, ODOO_USERNAME, ODOO_API_KEY requis')
  process.exit(2)
}

const FIELDS = [
  ['x_webflow_submission_id', 'Webflow Submission ID', true],
  ['x_webflow_page', 'Webflow Page', false],
  ['x_webflow_locale', 'Webflow Locale', false]
]

function escapeXml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function xmlValue(value) {
  if (typeof value === 'number') return `<int>${value}</int>`
  if (typeof value === 'boolean') return `<boolean>${value ? 1 : 0}</boolean>`
  if (Array.isArray(value))
    return `<array><data>${value.map((v) => `<value>${xmlValue(v)}</value>`).join('')}</data></array>`
  if (value && typeof value === 'object')
    return `<struct>${Object.entries(value)
      .map(([k, v]) => `<member><name>${k}</name><value>${xmlValue(v)}</value></member>`)
      .join('')}</struct>`
  return `<string>${escapeXml(value)}</string>`
}

async function call(service, method, params) {
  const body = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params
    .map((p) => `<param><value>${xmlValue(p)}</value></param>`)
    .join('')}</params></methodCall>`
  const response = await fetch(`${ODOO_URL}/xmlrpc/2/${service}`, {
    method: 'POST',
    headers: { 'content-type': 'text/xml' },
    body
  })
  const text = await response.text()
  if (text.includes('<fault>')) throw new Error(`XML-RPC fault: ${text.slice(0, 400)}`)
  return text
}

function ints(xml) {
  return [...xml.matchAll(/<int>(\d+)<\/int>/g)].map((m) => Number(m[1]))
}

const authXml = await call('common', 'authenticate', [ODOO_DB, ODOO_USERNAME, ODOO_API_KEY, {}])
const uid = ints(authXml)[0]
if (!uid) {
  console.error('Authentification refusée : vérifie ODOO_DB / login / clé')
  process.exit(1)
}

async function executeKw(model, method, args, kwargs = {}) {
  return call('object', 'execute_kw', [ODOO_DB, uid, ODOO_API_KEY, model, method, args, kwargs])
}

const modelXml = await executeKw('ir.model', 'search_read', [[['model', '=', 'helpdesk.ticket']]], {
  fields: ['id'],
  limit: 1
})
const modelId = ints(modelXml)[0]
if (!modelId) {
  console.error('Modèle helpdesk.ticket introuvable : module Helpdesk installé ?')
  process.exit(1)
}

for (const [name, label, index] of FIELDS) {
  const existing = await executeKw('ir.model.fields', 'search_count', [
    [
      ['model_id', '=', modelId],
      ['name', '=', name]
    ]
  ])
  if (ints(existing)[0] > 0) {
    console.log(`${name} : déjà présent`)
    continue
  }
  await executeKw('ir.model.fields', 'create', [
    {
      name,
      model_id: modelId,
      field_description: label,
      ttype: 'char',
      index,
      store: true
    }
  ])
  console.log(`${name} : créé`)
}
console.log('Configuration terminée')
