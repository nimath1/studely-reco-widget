import type { Logger } from './types.js'

export interface LogStream {
  write(chunk: string): unknown
}

function redact(text: string, secrets: readonly string[]): string {
  let output = text
  for (const secret of secrets) {
    if (secret) output = output.split(secret).join('[redacted]')
  }
  return output
}

function errorFields(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message
    }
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
