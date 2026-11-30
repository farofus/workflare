import fs from 'node:fs/promises'
import path from 'node:path'

function escapeDevVar(val: string): string {
  return `"${val.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dirname, '../..')
  const rawCfg = process.env['WORKFLARE_CONFIG'] ?? '{}'
  const compactCfg = JSON.stringify(JSON.parse(rawCfg))

  const lines = [
    `ENVIRONMENT=${escapeDevVar(process.env['WORKFLARE_ENV'] ?? 'development')}`,
    `DEV_ACCESS_EMAIL=${escapeDevVar(process.env['DEV_ACCESS_EMAIL'] ?? '')}`,
    `CF_ACCESS_TEAM_DOMAIN=${escapeDevVar(process.env['CF_ACCESS_TEAM_DOMAIN'] ?? '')}`,
    `CF_ACCESS_AUD=${escapeDevVar(process.env['CF_ACCESS_AUD'] ?? '')}`,
    `WORKFLARE_CONFIG=${escapeDevVar(compactCfg)}`,
  ]

  await fs.writeFile(path.join(repoRoot, '.dev.vars'), `${lines.join('\n')}\n`, {mode: 0o600})
}

await main()
