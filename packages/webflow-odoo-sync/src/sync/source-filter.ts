export function sourceHostname(value: string): string {
  const trimmed = value.trim()
  try {
    return new URL(trimmed).hostname.toLowerCase()
  } catch {
    return trimmed.toLowerCase()
  }
}

export function matchesSourceFilter(source: unknown, filter: readonly string[]): boolean {
  if (filter.length === 0) return true
  if (typeof source !== 'string' || !source.trim()) return false
  const host = sourceHostname(source)
  return filter.some((allowed) => allowed.trim().toLowerCase() === host)
}
