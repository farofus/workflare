import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * Quotes a value for `.dev.vars`. The dotenv parser keeps a quoted value
 * verbatim and has no escape for the quote character itself, so the value is
 * wrapped in a quote that it does not contain. Double quotes come last: inside
 * them the parser turns `\n` into a line break.
 */
function quoteDevVar(name: string, val: string): string {
  const quote = ["'", '`', '"'].find(q => !val.includes(q))
  if (quote === undefined || /[\r\n]/.test(val) || (quote === '"' && val.includes('\\'))) {
    throw new Error(`${name} cannot be written to .dev.vars: it mixes every quote character or spans several lines`)
  }
  return `${quote}${val}${quote}`
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dirname, '../..')
  const rawCfg = process.env['WORKFLARE_CONFIG'] ?? '{}'
  // JSON can spell an apostrophe as an escape, which leaves single quotes free to wrap the value.
  const compactCfg = JSON.stringify(JSON.parse(rawCfg)).replaceAll("'", String.raw`\u0027`)

  const lines = [
    `ENVIRONMENT=${quoteDevVar('ENVIRONMENT', process.env['WORKFLARE_ENV'] ?? 'development')}`,
    `DEV_ACCESS_EMAIL=${quoteDevVar('DEV_ACCESS_EMAIL', process.env['DEV_ACCESS_EMAIL'] ?? '')}`,
    `CF_ACCESS_TEAM_DOMAIN=${quoteDevVar('CF_ACCESS_TEAM_DOMAIN', process.env['CF_ACCESS_TEAM_DOMAIN'] ?? '')}`,
    `CF_ACCESS_AUD=${quoteDevVar('CF_ACCESS_AUD', process.env['CF_ACCESS_AUD'] ?? '')}`,
    `WORKFLARE_CONFIG=${quoteDevVar('WORKFLARE_CONFIG', compactCfg)}`,
  ]

  await fs.writeFile(path.join(repoRoot, '.dev.vars'), `${lines.join('\n')}\n`, {mode: 0o600})
}

await main()
