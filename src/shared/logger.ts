const REDACTED_KEYS = new Set([
  'password',
  'secret',
  'token',
  'authorization',
  'cookie',
  'cf-access-jwt-assertion',
  'workflare_config',
  'html',
  'textcontent',
  'body',
  'rawmime',
])

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return '[Truncated]'
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    }
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeValue(item, depth + 1))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]'
      } else {
        out[k] = sanitizeValue(v, depth + 1)
      }
    }
    return out
  }
  return value
}

function writeStructuredLog(level: LogLevel, moduleName: string, message: string, context?: Record<string, unknown>): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    module: moduleName,
    msg: message,
    ...(context === undefined ? {} : {ctx: sanitizeValue(context)}),
  }
  const line = JSON.stringify(payload)
  if (level === 'error') {
    // oxlint-disable-next-line no-console -- sole structured log sink for Workers/Node
    console.error(line)
    return
  }
  if (level === 'warn') {
    // oxlint-disable-next-line no-console -- sole structured log sink for Workers/Node
    console.warn(line)
    return
  }
  // oxlint-disable-next-line no-console -- sole structured log sink for Workers/Node
  console.info(line)
}

export interface Logger {
  debug: (message: string, context?: Record<string, unknown>) => void
  info: (message: string, context?: Record<string, unknown>) => void
  warn: (message: string, context?: Record<string, unknown>) => void
  error: (message: string, context?: Record<string, unknown>) => void
}

export function createLogger(moduleName: string): Logger {
  return {
    debug: (message, context) => writeStructuredLog('debug', moduleName, message, context),
    info: (message, context) => writeStructuredLog('info', moduleName, message, context),
    warn: (message, context) => writeStructuredLog('warn', moduleName, message, context),
    error: (message, context) => writeStructuredLog('error', moduleName, message, context),
  }
}
