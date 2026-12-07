import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { FileLock } from './lock.js'

async function lockPath() {
  return join(await mkdtemp(join(tmpdir(), 'wos-lock-')), 'sync.lock')
}

describe('FileLock', () => {
  it('exclut un second acquéreur puis libère', async () => {
    const path = await lockPath()
    const first = new FileLock(path, 60_000)
    const second = new FileLock(path, 60_000)

    await expect(first.acquire()).resolves.toBe(true)
    await expect(second.acquire()).resolves.toBe(false)
    await first.release()
    await expect(second.acquire()).resolves.toBe(true)
    await second.release()
  })

  it('remplace un verrou stale', async () => {
    const path = await lockPath()
    await writeFile(path, JSON.stringify({ token: 'old', createdAt: Date.now() - 120_000 }))
    const lock = new FileLock(path, 60_000)

    await expect(lock.acquire()).resolves.toBe(true)
    await lock.release()
  })
})
