import { describe, expect, it } from 'vitest'

import { mapSubmission } from './mapping.js'
import type { WebflowSubmission } from '../types.js'

const options = {
  localeMap: { 'locale-es': 'es', 'locale-en': 'en' },
  defaultLocale: 'fr'
}

function submission(
  formResponse: Record<string, unknown>,
  overrides: Partial<WebflowSubmission> = {}
): WebflowSubmission {
  return {
    id: 'sub-1',
    displayName: 'Message Form',
    dateSubmitted: '2026-12-03T10:00:00.000Z',
    formResponse,
    localeId: 'locale-es',
    publishedPath: '/mexique',
    ...overrides
  }
}

describe('mapSubmission', () => {
  it('mappe le cas nominal de la spec', () => {
    const mapped = mapSubmission(
      submission({
        firstname: '  Alice ',
        lastname: ' Martin ',
        Email: ' ALICE@EXAMPLE.COM ',
        Phone: '  +33 1 22 33  ',
        Message: 'Bonjour\nDeuxième ligne',
        Service: 'Visa & accueil',
        Field: 'valeur <b>'
      }),
      options
    )

    expect(mapped.partner).toEqual({
      name: 'Alice Martin',
      email: 'alice@example.com',
      phone: '+33 1 22 33'
    })
    expect(mapped.ticket.name).toBe('Contact par formulaire du site web – Alice Martin')
    expect(mapped.ticket.partner_name).toBe('Alice Martin')
    expect(mapped.ticket.partner_email).toBe('alice@example.com')
    expect(mapped.ticket.partner_phone).toBe('+33 1 22 33')
    expect(mapped.ticket.x_webflow_submission_id).toBe('sub-1')
    expect(mapped.ticket.x_webflow_page).toBe('/mexique')
    expect(mapped.ticket.x_webflow_locale).toBe('es')
    expect(mapped.ticket.description).toBe(
      'Message : Bonjour<br>Deuxième ligne<br>Soumis le 03/12/2026 à 10:00 (UTC)<br>Service : Visa &amp; accueil<br>Field : valeur &lt;b&gt;'
    )
  })

  it('échappe le HTML du message tout en convertissant les sauts de ligne', () => {
    const mapped = mapSubmission(
      submission({ Message: '<script>alert("x")</script>\n&amp;', Email: 'a@example.com' }),
      options
    )

    expect(mapped.ticket.description).toContain(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br>&amp;amp;'
    )
    expect(mapped.ticket.description).not.toContain('<script>')
  })

  it('reconnaît les variantes de libellés sans les dupliquer en champs supplémentaires', () => {
    const mapped = mapSubmission(
      submission({
        'First Name': 'Grace',
        'Last Name': 'Hopper',
        email: 'grace@example.com',
        phone: '123',
        message: 'Test'
      }),
      options
    )

    expect(mapped.partner?.name).toBe('Grace Hopper')
    expect(mapped.ticket.partner_email).toBe('grace@example.com')
    expect(mapped.ticket.description).toBe('Message : Test<br>Soumis le 03/12/2026 à 10:00 (UTC)')
  })

  it('crée un ticket sans partner quand email manque', () => {
    const mapped = mapSubmission(
      submission(
        { firstname: 'Alice', Message: 'Sans email' },
        { formResponse: { firstname: 'Alice', Message: 'Sans email' } }
      ),
      options
    )

    expect(mapped.partner).toBeNull()
    expect(mapped.ticket.name).toBe('Contact par formulaire du site web – Alice')
    expect(mapped.ticket.partner_email).toBe('')
  })

  it('utilise email puis Visiteur inconnu comme fallback de nom', () => {
    const byEmail = mapSubmission(submission({ Email: 'x@example.com', Message: 'm' }), options)
    const anonymous = mapSubmission(submission({ Message: 'm' }), options)

    expect(byEmail.ticket.name).toBe('Contact par formulaire du site web – x@example.com')
    expect(byEmail.partner?.name).toBe('x@example.com')
    expect(anonymous.ticket.name).toBe('Contact par formulaire du site web – Visiteur inconnu')
  })

  it('mappe locale primaire null sur le défaut et locale inconnue sur vide', () => {
    const primary = mapSubmission(submission({ Message: 'm' }, { localeId: null }), options)
    const unknown = mapSubmission(submission({ Message: 'm' }, { localeId: 'locale-de' }), options)

    expect(primary.ticket.x_webflow_locale).toBe('fr')
    expect(unknown.ticket.x_webflow_locale).toBe('')
  })

  it('supporte publishedPath absent et valeurs supplémentaires non texte', () => {
    const mapped = mapSubmission(
      submission(
        { Message: 'm', Service: null, Field: ['a', 'b'], Count: 2, Consent: true },
        { publishedPath: undefined }
      ),
      options
    )

    expect(mapped.ticket.x_webflow_page).toBe('')
    expect(mapped.ticket.description).toContain('Field : [&quot;a&quot;,&quot;b&quot;]')
    expect(mapped.ticket.description).toContain('Count : 2')
    expect(mapped.ticket.description).toContain('Consent : true')
    expect(mapped.ticket.description).not.toContain('Service :')
  })

  it('affiche le champ Source sous le label Page', () => {
    const mapped = mapSubmission(
      submission({
        firstname: 'Alice',
        Email: 'alice@example.com',
        Message: 'Bonjour',
        Source: 'https://studely.com/fr/contactez-nous'
      }),
      options
    )

    expect(mapped.ticket.description).toContain('Page : https://studely.com/fr/contactez-nous')
    expect(mapped.ticket.description).not.toContain('Source :')
  })

  it('fusionne Source et Page URL en une seule ligne Page', () => {
    const mapped = mapSubmission(
      submission({
        firstname: 'Jane',
        Email: 'jane@example.com',
        Message: 'Hello',
        Source: 'studely.webflow.io',
        'Page URL': '/en'
      }),
      options
    )

    expect(mapped.ticket.description).toContain('Page : studely.webflow.io/en')
    expect(mapped.ticket.description).not.toContain('Source :')
    expect(mapped.ticket.description).not.toContain('Page URL :')
  })

  it('n invente pas de double slash et garde le lien complet tel quel', () => {
    const full = mapSubmission(
      submission({
        Message: 'm',
        Source: 'https://studely.com/fr/contact',
        'Page URL': '/fr/contact'
      }),
      options
    )
    const bare = mapSubmission(submission({ Message: 'm', Source: 'studely.com' }), options)

    expect(full.ticket.description).toContain('Page : https://studely.com/fr/contact')
    expect(full.ticket.description).not.toContain('/fr/contact/fr/contact')
    expect(bare.ticket.description).toContain('Page : studely.com')
  })

  it('exclut les variantes telephone de la description et alimente partner_phone', () => {
    const mapped = mapSubmission(
      submission({
        firstname: 'Jane',
        Email: 'jane@example.com',
        Message: 'm',
        'Phone number': '0197699890'
      }),
      options
    )

    expect(mapped.ticket.partner_phone).toBe('0197699890')
    expect(mapped.ticket.description).not.toContain('Phone number')
  })
})
