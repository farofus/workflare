import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import {parseWorkflareConfig} from '@/shared/config'
import {interpolateEnvVars, type WorkflareProject} from '@/shared/project'
import {err, ok, type Result} from '@/shared/result'

export interface ResolvedSecretsBundle {
  WORKFLARE_CONFIG: string
  CF_ACCESS_TEAM_DOMAIN?: string
  CF_ACCESS_AUD?: string
}

/**
 * Resolves the Worker secrets for a project: from `--secrets-file` when given,
 * otherwise from the manifest's `configFile` or the `WORKFLARE_CONFIG`
 * environment variable. Resolves to `undefined` when none is provided.
 */
export async function resolveSecretsBundle(
  project: WorkflareProject,
  projectDir: string,
  secretsFileFlag?: string,
): Promise<Result<ResolvedSecretsBundle | undefined>> {
  if (secretsFileFlag) {
    const absSecretsPath = path.resolve(secretsFileFlag)
    if (!fs.existsSync(absSecretsPath)) {
      return err('NOT_FOUND', `Secrets file not found: ${absSecretsPath}`)
    }
    const rawText = await fsp.readFile(absSecretsPath, 'utf8')
    const interpolated = interpolateEnvVars(rawText)
    if (!interpolated.ok) return interpolated

    let parsedObj: unknown
    try {
      parsedObj = JSON.parse(interpolated.data)
    } catch (cause) {
      return err('CONFIG_ERROR', 'Secrets file is not valid JSON', {
        reason: cause instanceof Error ? cause.message : String(cause),
      })
    }

    if (parsedObj === null || typeof parsedObj !== 'object' || Array.isArray(parsedObj)) {
      return err('CONFIG_ERROR', 'Secrets file must be a JSON object')
    }

    const record = parsedObj as Record<string, unknown>
    const rawWorkflareCfg =
      record['WORKFLARE_CONFIG'] !== undefined
        ? typeof record['WORKFLARE_CONFIG'] === 'string'
          ? record['WORKFLARE_CONFIG']
          : JSON.stringify(record['WORKFLARE_CONFIG'])
        : 'servers' in record && 'accounts' in record && 'users' in record
          ? JSON.stringify(record)
          : undefined

    if (!rawWorkflareCfg) {
      return err('CONFIG_ERROR', 'Secrets file must contain WORKFLARE_CONFIG (or servers/accounts/users keys)')
    }

    const validCfg = parseWorkflareConfig(rawWorkflareCfg)
    if (!validCfg.ok) return validCfg

    const teamDomain =
      typeof record['CF_ACCESS_TEAM_DOMAIN'] === 'string' && record['CF_ACCESS_TEAM_DOMAIN'].length > 0
        ? record['CF_ACCESS_TEAM_DOMAIN']
        : project.access?.teamDomain
    const aud = typeof record['CF_ACCESS_AUD'] === 'string' && record['CF_ACCESS_AUD'].length > 0 ? record['CF_ACCESS_AUD'] : project.access?.aud

    return ok({
      WORKFLARE_CONFIG: JSON.stringify(validCfg.data),
      ...(teamDomain ? {CF_ACCESS_TEAM_DOMAIN: teamDomain} : {}),
      ...(aud ? {CF_ACCESS_AUD: aud} : {}),
    })
  }

  let rawConfigJson: string | undefined
  if (project.configFile) {
    const cfgPath = path.resolve(projectDir, project.configFile)
    if (!fs.existsSync(cfgPath)) {
      return err('NOT_FOUND', `configFile not found: ${cfgPath}`)
    }
    const rawText = await fsp.readFile(cfgPath, 'utf8')
    const interpolated = interpolateEnvVars(rawText)
    if (!interpolated.ok) return interpolated
    rawConfigJson = interpolated.data
  } else {
    rawConfigJson = process.env['WORKFLARE_CONFIG']
  }

  if (!rawConfigJson) {
    return ok(undefined)
  }

  const validCfg = parseWorkflareConfig(rawConfigJson)
  if (!validCfg.ok) return validCfg

  return ok({
    WORKFLARE_CONFIG: JSON.stringify(validCfg.data),
    ...(project.access?.teamDomain ? {CF_ACCESS_TEAM_DOMAIN: project.access.teamDomain} : {}),
    ...(project.access?.aud ? {CF_ACCESS_AUD: project.access.aud} : {}),
  })
}
