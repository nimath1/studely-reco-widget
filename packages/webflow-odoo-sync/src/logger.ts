import type { Logger } from './types.js'

export interface LogStream {
  write(chunk: string): unknown
}

function redact(text: string, secrets: readonly string[]): string {
  let output = text
  for (const secret of secrets) {
    if (secret) output = output.split(secret).join('[redacted]')
  }
  return redactEmails(output)
}

function isEmailDelimiter(char: string | undefined): boolean {
  return (
    char === undefined || /\s/.test(char) || ['"', "'", ',', ';', '<', '>', '(', ')'].includes(char)
  )
}

function redactEmails(text: string): string {
  let output = ''
  let rest = text
  for (;;) {
    const at = rest.indexOf('@')
    if (at < 0) return output + rest
    let start = at
    while (!isEmailDelimiter(rest[start - 1])) start -= 1
    let end = at + 1
    while (!isEmailDelimiter(rest[end])) end += 1
    output += rest.slice(0, start) + '[email-redacted]'
    rest = rest.slice(end)
  }
}

function errorFields(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const fields: Record<string, unknown> = {
      errorName: error.name,
      errorMessage: error.message
    }
    if ('faultCode' in error) fields.faultCode = error.faultCode
    if (error.cause !== undefined) {
      const cause = error.cause
      fields.errorCause = (
        cause instanceof Error ? `${cause.name}: ${cause.message}` : (JSON.stringify(cause) ?? '')
      ).slice(0, 300)
    }
    // certains throw produisent un message vide : la pile garde la premiere ligne utile
    if (!error.message && error.stack) fields.errorMessage = error.stack.split('\n')[0]
    return fields
  }
  return {
    errorName: 'UnknownError',
    errorMessage: String(error)
  }
}

export function createLogger(stream: LogStream, secrets: readonly string[] = []): Logger {
  function write(
    level: 'info' | 'warn' | 'error',
    event: string,
    fields: Record<string, unknown>
  ): void {
    const line = {
      ts: new Date().toISOString(),
      level,
      event,
      ...fields
    }
    stream.write(`${redact(JSON.stringify(line), secrets)}\n`)
  }

  return {
    info(event, fields = {}) {
      write('info', event, fields)
    },
    warn(event, fields = {}) {
      write('warn', event, fields)
    },
    error(event, error, fields = {}) {
      write('error', event, { ...fields, ...errorFields(error) })
    }
  }
}
