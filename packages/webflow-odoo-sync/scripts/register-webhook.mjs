#!/usr/bin/env node
// Enregistre le webhook form_submission sur le site Webflow.
// Prérequis : token avec les scopes forms:read ET sites:write.
// Usage : WEBFLOW_TOKEN=xxx node scripts/register-webhook.mjs https://votre-fonction.vercel.app/api/webhook
//         node scripts/register-webhook.mjs --list   (inventaire des webhooks du site)

const token = process.env.WEBFLOW_TOKEN
const siteId = process.env.WEBFLOW_SITE_ID ?? '68eaae26b2ec514e9b948550'
let baseUrl = process.env.WEBFLOW_API_BASE_URL ?? 'https://api.webflow.com'
while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1)

if (!token) {
  console.error('WEBFLOW_TOKEN requis')
  process.exit(2)
}

const headers = {
  authorization: `Bearer ${token}`,
  accept: 'application/json',
  'content-type': 'application/json'
}

if (process.argv[2] === '--list') {
  const response = await fetch(`${baseUrl}/v2/sites/${encodeURIComponent(siteId)}/webhooks`, {
    headers
  })
  console.log(JSON.stringify(await response.json(), null, 2))
  process.exit(response.ok ? 0 : 1)
}

const targetUrl = process.argv[2]
if (!targetUrl || !targetUrl.startsWith('https://')) {
  console.error('Usage : register-webhook.mjs https://<url-fonction>/api/webhook | --list')
  process.exit(2)
}

const response = await fetch(`${baseUrl}/v2/sites/${encodeURIComponent(siteId)}/webhooks`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ triggerType: 'form_submission', url: targetUrl })
})
const body = await response.json()
console.log(JSON.stringify(body, null, 2))

if (!response.ok) process.exit(1)
console.error('')
console.error(
  'Webhook créé. Récupère le secret dans la réponse ci-dessus (champ secret ou équivalent),'
)
console.error('puis configure WEBFLOW_WEBHOOK_SECRET dans les variables Vercel.')
