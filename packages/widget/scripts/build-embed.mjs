#!/usr/bin/env node
/**
 * Génère les assets de l'embed Webflow dans dist-embed/ :
 *
 *   reco-embed.css      style minifié du widget — servi par Vercel
 *                       (/reco/v1/), comme reco.js.
 *   reco-embed.js       i18n (5 locales de embed/translations.json) +
 *                       open/close concaténés et minifiés — servi pareil.
 *   webflow-head.html   <link> CSS à coller une fois dans le head custom
 *                       code du projet Webflow.
 *   webflow-footer.html <script src> à coller une fois dans le footer
 *                       custom code du projet Webflow.
 *   webflow-embed.html  <dialog> + <noscript> à coller dans le Code Embed
 *                       de la page. En local (hors CI) copié au presse-papier.
 *
 * Plus rien n'est minifié à la main ni collé en inline : le CSS/JS vivent
 * sur le CDN versionné, une mise à jour du widget = un redéploiement
 * Vercel, sans republier Webflow.
 *
 * Sources canoniques : index.html (style, dialog, noscript, open/close) et
 * embed/ (traductions + script i18n). Le garde-fou ci-dessous échoue si les
 * libellés FR d'index.html et translations.json divergent — plus de drift
 * silencieux entre la page de dev et l'embed en production.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { JSDOM } from 'jsdom'

const CDN_BASE = 'https://studely-reco-widget.vercel.app/reco/v1'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'dist-embed')

const { document } = new JSDOM(readFileSync(join(root, 'index.html'), 'utf8')).window
const translations = JSON.parse(readFileSync(join(root, 'embed/translations.json'), 'utf8'))

// Apostrophe typographique ou droite : même libellé — le garde-fou compare
// le contenu, pas la convention de typographie.
const normalize = (text) => (text ?? '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()

// ── Garde-fou : libellés FR d'index.html ↔ translations.fr synchronisés ──
const dialog = document.querySelector('dialog[data-reco-widget]')
if (!dialog) throw new Error('<dialog data-reco-widget> introuvable dans index.html')

const drifts = []
const htmlLabels = new Map()
for (const span of dialog.querySelectorAll('[data-reco-label]')) {
  htmlLabels.set(span.getAttribute('data-reco-label'), normalize(span.textContent))
}
for (const [key, value] of Object.entries(translations.fr)) {
  if (!key.startsWith('reco.')) continue
  if (!htmlLabels.has(key)) {
    drifts.push(`${key} : présent dans translations.fr, absent d'index.html`)
  } else if (htmlLabels.get(key) !== normalize(value)) {
    drifts.push(`${key} : texte différent entre index.html et translations.fr`)
  }
}
for (const key of htmlLabels.keys()) {
  if (!(key in translations.fr))
    drifts.push(`${key} : présent dans index.html, absent de translations.fr`)
}
if (drifts.length) {
  console.error('Libellés désynchronisés — aligner index.html et embed/translations.json :')
  for (const drift of drifts) console.error(`  - ${drift}`)
  process.exit(1)
}

// ── Extraction des blocs canoniques ──
// Les sections balisées embed-exclude-start/end (font-face dev, body de la
// page de démo — casserait la page Webflow hôte) ne partent pas dans l'embed.
const css = (document.querySelector('head style')?.textContent ?? '').replace(
  /\/\*\s*embed-exclude-start[\s\S]*?embed-exclude-end[\s\S]*?\*\//g,
  ''
)
if (!css.trim()) throw new Error('<style> introuvable dans index.html')
// Les marqueurs mal appairés ne crient pas : ils vident des règles
// silencieusement (le `:root` des variables a été mangé une fois). Verrou.
for (const required of [':root', '--reco-primary', '[data-reco-launcher]']) {
  if (!css.includes(required)) {
    throw new Error(
      `CSS incomplet après exclusions — ${required} absent, vérifier les marqueurs embed-exclude`
    )
  }
}
if (css.includes('font-face') || /(?:^|[;}])\s*body\s*[{]/.test(css)) {
  throw new Error(
    'CSS contient font-face ou body — les marqueurs embed-exclude ne couvrent plus ces blocs'
  )
}

// Le <dialog> part vide : le script i18n génère [data-reco-labels] à
// l'exécution — les libellés vivent uniquement dans reco-embed.js.
const attrs = [...dialog.attributes]
  .map((attr) => (attr.value === '' ? attr.name : `${attr.name}="${attr.value}"`))
  .join(' ')
const dialogHtml = `<dialog ${attrs}></dialog>`

const noscript = document
  .querySelector('noscript')
  ?.outerHTML.replace(/>\s+</g, '><')
  .replace(/\s{2,}/g, ' ')
if (!noscript) throw new Error('<noscript> introuvable dans index.html')

// Open/close : seul <script> sans type du body (le bootstrap dev est en
// type=module, le script de locale est dans <head>).
const openCloseScript = [...document.body.querySelectorAll('script')].find(
  (script) => script.getAttribute('type') === null
)
if (!openCloseScript?.textContent.includes('data-reco-launcher')) {
  throw new Error('script open/close introuvable dans index.html')
}

// Traductions restructurées en table { locales, entries: clé → valeurs } :
// chaque clé n'est écrite qu'une fois dans le bundle au lieu de cinq.
// Ordre des valeurs = ordre de LOCALES, trou null → repli FR à l'exécution.
const LOCALES = ['fr', 'en', 'es', 'de', 'ar']
const allKeys = [...new Set(LOCALES.flatMap((locale) => Object.keys(translations[locale] ?? {})))]
const entries = {}
for (const key of allKeys) {
  entries[key] = LOCALES.map((locale) => translations[locale]?.[key] ?? null)
}
for (const locale of LOCALES.slice(1)) {
  const missing = allKeys.filter((key) => !(key in (translations[locale] ?? {})))
  if (missing.length) {
    console.warn(
      `locale ${locale} : ${missing.length} clé(s) absente(s) → repli FR (${missing.join(', ')})`
    )
  }
}
const table = { locales: LOCALES, entries }

const i18nSource = readFileSync(join(root, 'embed/i18n-inline.js'), 'utf8').replaceAll(
  '__RECO_TRANSLATIONS__',
  JSON.stringify(table)
)

// i18n puis open/close concaténés AVANT minification : un seul passage
// esbuild (plus compact), les blocs { } des sources isolent les portées.
// charset utf8 : sans ça esbuild échappe tout non-ASCII en \uXXXX — l'arabe
// multipliait le poids par trois.
const jsSource = `${i18nSource}\n${openCloseScript.textContent}`
const [cssResult, jsResult] = await Promise.all([
  transform(css, { loader: 'css', minify: true, charset: 'utf8' }),
  transform(jsSource, { loader: 'js', minify: true, target: 'es2020', charset: 'utf8' })
])
const cssMin = cssResult.code.trim()
const jsMin = jsResult.code.trim()

// Head custom code Webflow : à coller une fois pour le projet entier.
const headSnippet = `<link rel="stylesheet" href="${CDN_BASE}/reco-embed.css">`

// Code Embed de la page : configuration seule, quelques centaines de
// caractères — loin sous la limite des 50 000 de Webflow.
const bodySnippet = [dialogHtml, noscript].join('\n')

// Footer code Webflow (projet entier, une fois) : les deux scripts en
// defer — reco-embed.js puis reco.js dans cet ordre, exécutés avant
// DOMContentLoaded quand le bootstrap de reco.js scanne le DOM. Une seule
// collation : impossible de déployer la page sans le widget lui-même.
const footerSnippet = [
  `<script defer src="${CDN_BASE}/reco-embed.js"></script>`,
  `<script defer src="${CDN_BASE}/reco.js"></script>`
].join('\n')

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'reco-embed.css'), `${cssMin}\n`)
writeFileSync(join(outDir, 'reco-embed.js'), `${jsMin}\n`)
writeFileSync(join(outDir, 'webflow-head.html'), `${headSnippet}\n`)
writeFileSync(join(outDir, 'webflow-footer.html'), `${footerSnippet}\n`)
writeFileSync(join(outDir, 'webflow-embed.html'), `${bodySnippet}\n`)

const size = (s) => s.length.toLocaleString('fr-FR')
console.log(`dist-embed/reco-embed.css    — ${size(cssMin)} caractères`)
console.log(`dist-embed/reco-embed.js     — ${size(jsMin)} caractères`)
console.log(`dist-embed/webflow-head.html — head projet, une fois`)
console.log(`dist-embed/webflow-footer.html — footer projet, une fois`)
console.log(`dist-embed/webflow-embed.html — ${size(bodySnippet)} caractères, Code Embed page`)

if (!process.env.CI && !process.argv.includes('--no-copy') && process.platform === 'darwin') {
  execFileSync('pbcopy', [], { input: bodySnippet })
  console.log('Copié dans le presse-papier — coller dans le Code Embed Webflow.')
}
