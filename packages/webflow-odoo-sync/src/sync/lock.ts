import { randomUUID } from 'node:crypto'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'

export class FileLock {
  private readonly token = randomUUID()

  constructor(
    private readonly path: string,
    private readonly staleMs: number
  ) {}

  async acquire(): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await writeFile(this.path, JSON.stringify({ token: this.token, createdAt: Date.now() }), {
          flag: 'wx'
        })
        return true
      } catch (error) {
        if (!isAlreadyExists(error)) throw error
        if (!(await this.removeIfStale())) return false
      }
    }
    return false
  }

  async release(): Promise<void> {
    let owned = false
    try {
      const raw = JSON.parse(await readFile(this.path, 'utf8')) as { token?: unknown }
      owned = raw.token === this.token
    } catch {
      return
    }
    if (owned) await rm(this.path, { force: true })
  }

  private async removeIfStale(): Promise<boolean> {
    try {
      const raw = await readFile(this.path, 'utf8')
      const parsed = JSON.parse(raw) as { createdAt?: unknown }
      const createdAt =
        typeof parsed.createdAt === 'number' ? parsed.createdAt : (await stat(this.path)).mtimeMs
      if (Date.now() - createdAt <= this.staleMs) return false
      await rm(this.path, { force: true })
      return true
    } catch {
      return false
    }
  }
}

function isAlreadyExists(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === 'EEXIST'
  )
}
