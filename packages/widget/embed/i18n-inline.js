// Script i18n inline de l'embed Webflow — source lisible, minifiée et
// injectée dans l'embed par scripts/build-embed.mjs. `__RECO_TRANSLATIONS__`
// est remplacé par le contenu de embed/translations.json à la génération.
//
// Rôle : avant que reco.js ne démarre, résout la locale (attribut du
// conteneur, ?lang=, <html lang>, préfixe de chemin Webflow Localization),
// pose lang/dir sur le conteneur, génère le bloc [data-reco-labels] que
// reco.js lit, et préfixe data-reco-advisor-url de la locale d'URL
// (/en/mexique#contact) quand la page est localisée par chemin.
//
// Bloc `{ }` volontaire : les const d'un <script> classique sont partagées
// entre scripts de la page — le bloc isole l'embed, même en plusieurs
// exemplaires. Les libellés launcherOpen/launcherClose (sans préfixe
// "reco.") ne partent pas dans les spans : le script open/close les lit
// via window.__recoI18n.
{
  // DATA = { locales: [...], entries: { clé: [valeur par locale] } } —
  // chaque clé n'apparaît qu'une fois dans l'embed (limite 50 000).
  const DATA = __RECO_TRANSLATIONS__
  const LOCALES = DATA.locales
  const DEFAULT_LOCALE = 'fr'
  const RTL_LOCALES = ['ar', 'he', 'fa', 'ur']

  // Script deferré dans <head> (CDN) : currentScript.parentElement est le
  // head, qui ne contient pas le widget — repli sur document. Inline dans
  // l'embed : le parent contient le widget et le scope est préservé.
  // Plusieurs widgets possibles dans la page (footer responsive dupliqué
  // en variantes mobile/desktop) : tous sont configurés.
  const parent = document.currentScript?.parentElement
  const scope = parent?.querySelector?.('[data-reco-widget]') ? parent : document
  const widgets = scope.querySelectorAll('[data-reco-widget]')

  // "es-MX" → "es" ; null/vide/inconnu → undefined (jamais de repli ici).
  const matchLocale = (value) => {
    const raw = String(value || '').toLowerCase()
    return LOCALES.find((locale) => raw === locale || raw.startsWith(`${locale}-`))
  }

  let queryLang = null
  try {
    queryLang = new URLSearchParams(location.search).get('lang')
  } catch {
    // localStorage/URL indisponible (mode privé) : laisser queryLang à null.
  }

  const pathSegment = location.pathname.split('/')[1] || ''
  const pathLocale = matchLocale(pathSegment)
  const lang =
    matchLocale(widgets[0]?.dataset.recoLang) ||
    matchLocale(queryLang) ||
    matchLocale(document.documentElement.lang) ||
    pathLocale ||
    DEFAULT_LOCALE
  // Traduction manquante dans la locale active → repli français (index 0).
  const localeIndex = LOCALES.indexOf(lang)
  const labels = {}
  for (const [key, values] of Object.entries(DATA.entries)) {
    labels[key] = values[localeIndex] ?? values[0]
  }

  window.__recoI18n = { lang, t: labels }

  for (const widget of widgets) {
    widget.lang = lang
    widget.dataset.recoLang = lang
    if (RTL_LOCALES.includes(lang)) {
      widget.dir = 'rtl'
    } else {
      widget.removeAttribute('dir')
    }

    // Les spans [data-reco-label] sont générés (pas copiés dans l'embed) :
    // une seule source de texte, le JSON de traductions.
    let container = widget.querySelector('[data-reco-labels]')
    if (!container) {
      container = document.createElement('div')
      container.setAttribute('data-reco-labels', '')
      container.hidden = true
      widget.prepend(container)
    }
    container.replaceChildren(
      ...Object.entries(labels)
        .filter(([key]) => key.startsWith('reco.'))
        .map(([key, value]) => {
          const span = document.createElement('span')
          span.setAttribute('data-reco-label', key)
          span.textContent = value
          return span
        })
    )

    // advisorUrl peut être surchargée par locale dans le JSON ; sinon la
    // page localisée par chemin (/en/mexique) préfixe l'URL de repli.
    if (labels.advisorUrl) {
      widget.dataset.recoAdvisorUrl = labels.advisorUrl
    } else {
      const advisorUrl = widget.dataset.recoAdvisorUrl || ''
      const prefix = pathLocale ? `/${pathSegment}` : ''
      if (prefix && advisorUrl.startsWith('/') && !advisorUrl.startsWith(`${prefix}/`)) {
        widget.dataset.recoAdvisorUrl = prefix + advisorUrl
      }
    }
  }
}
