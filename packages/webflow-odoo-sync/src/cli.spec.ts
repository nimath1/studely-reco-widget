import { describe, expect, it } from 'vitest'

import { parseCliArgs } from './cli.js'

describe('parseCliArgs', () => {
  it('accepte --once, --watch et --help', () => {
    expect(parseCliArgs(['--once'])).toEqual({ mode: 'once' })
    expect(parseCliArgs(['--watch'])).toEqual({ mode: 'watch' })
    expect(parseCliArgs(['--help'])).toEqual({ mode: 'help' })
  })

  it('rejette une option inconnue ou modes combinés', () => {
    expect(() => parseCliArgs(['--wat'])).toThrow('option inconnue')
    expect(() => parseCliArgs(['--once', '--watch'])).toThrow('incompatibles')
  })
})
