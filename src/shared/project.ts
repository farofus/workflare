import {z} from 'zod'

import {err, ok, type Result} from '@/shared/result'

export const WorkflareRouteSchema = z.object({
  pattern: z.string().min(1),
  customDomain: z.boolean().optional(),
  zoneName: z.string().min(1).optional(),
})
export type WorkflareRoute = z.infer<typeof WorkflareRouteSchema>

export const WorkflareAccessSchema = z.object({
  teamDomain: z.string().min(1),
  aud: z.string().min(1),
})
export type WorkflareAccess = z.infer<typeof WorkflareAccessSchema>

export const WorkflareProjectSchema = z.object({
  $schema: z.string().optional(),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, 'Worker name must be lowercase alphanumeric with hyphens'),
  accountId: z.string().min(1).optional(),
  customDomain: z.string().min(1).optional(),
  routes: z.array(WorkflareRouteSchema).optional(),
  workersDev: z.boolean().default(false),
  previewUrls: z.boolean().default(false),
  compatibilityDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .default('2026-11-27'),
  observability: z.boolean().default(true),
  access: WorkflareAccessSchema.optional(),
  configFile: z.string().min(1).optional(),
})
export type WorkflareProject = z.output<typeof WorkflareProjectSchema>

const ENV_PLACEHOLDER_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g

export function interpolateEnvVars(raw: string, env: Record<string, string | undefined> = process.env): Result<string> {
  const missing = new Set<string>()
  const interpolated = raw.replace(ENV_PLACEHOLDER_RE, (_match, varName: string) => {
    const val = env[varName]
    if (val === undefined || val.length === 0) {
      missing.add(varName)
      return ''
    }
    return val
  })

  if (missing.size > 0) {
    const list = [...missing].join(', ')
    return err('CONFIG_ERROR', `Missing required environment variable(s): ${list}`, {
      missingVariables: [...missing],
    })
  }
  return ok(interpolated)
}

export function parseWorkflareProject(rawJson: string, env: Record<string, string | undefined> = process.env): Result<WorkflareProject> {
  const interpolated = interpolateEnvVars(rawJson, env)
  if (!interpolated.ok) {
    return interpolated
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(interpolated.data)
  } catch (cause) {
    return err('CONFIG_ERROR', 'workflare.json is not valid JSON', {
      reason: cause instanceof Error ? cause.message : String(cause),
    })
  }

  const validated = WorkflareProjectSchema.safeParse(parsed)
  if (!validated.success) {
    return err('CONFIG_ERROR', 'workflare.json failed schema validation', {
      issues: validated.error.issues.map(i => ({path: i.path.join('.'), message: i.message})),
    })
  }

  return ok(validated.data)
}

const WorkerOutputConfigSchema = z.looseObject({
  name: z.string().min(1),
  env: z.record(z.string(), z.looseObject({type: z.string()})).default({}),
})

/** A Worker config from a Build Output tree (`worker.config.json`), in the `cloudflare.config.ts` shape. */
export type WorkerOutputConfig = z.output<typeof WorkerOutputConfigSchema>

export function parseWorkerOutputConfig(rawJson: string): Result<WorkerOutputConfig> {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch (cause) {
    return err('CONFIG_ERROR', 'Packaged Worker config is not valid JSON', {
      reason: cause instanceof Error ? cause.message : String(cause),
    })
  }

  const validated = WorkerOutputConfigSchema.safeParse(parsed)
  if (!validated.success) {
    return err('CONFIG_ERROR', 'Packaged Worker config failed validation', {
      issues: validated.error.issues.map(i => ({path: i.path.join('.'), message: i.message})),
    })
  }
  return ok(validated.data)
}

/**
 * Applies a `workflare.json` manifest to the Worker config that the Workflare
 * build produced. The build owns the bundle, bindings, and Durable Object
 * exports; the manifest owns the name, routing, and account-level switches.
 */
export function buildWorkerOutputConfig(project: WorkflareProject, packaged: WorkerOutputConfig): WorkerOutputConfig {
  const {domains: _packagedDomains, triggers: _packagedTriggers, ...base} = packaged
  const routes = project.routes ?? []
  const domains = routes.filter(r => r.customDomain === true).map(r => r.pattern)
  const triggers = routes
    .filter(r => r.customDomain !== true)
    .map(r => ({type: 'fetch', pattern: r.pattern, ...(r.zoneName !== undefined ? {zone: r.zoneName} : {})}))

  // Durable Object bindings name the Worker that exports the class, so the
  // ones that point at the packaged Worker must follow the rename.
  const env = Object.fromEntries(
    Object.entries(packaged.env).map(([key, binding]) => [
      key,
      binding.type === 'durable-object' && binding['worker'] === packaged.name ? {...binding, worker: project.name} : binding,
    ]),
  )

  return {
    ...base,
    name: project.name,
    compatibilityDate: project.compatibilityDate,
    workersDev: project.workersDev,
    previewUrls: project.previewUrls,
    observability: {enabled: project.observability},
    ...(domains.length > 0 ? {domains} : {}),
    ...(triggers.length > 0 ? {triggers} : {}),
    env,
  }
}

/**
 * Declares secrets on a Worker config for local runs. The local Workers
 * runtime only hands a value to a declared binding, and takes it from the
 * process environment. Never use this for a deploy: a declared secret is
 * required there.
 */
export function declareLocalSecrets(config: WorkerOutputConfig, names: readonly string[]): WorkerOutputConfig {
  return {
    ...config,
    env: {...config.env, ...Object.fromEntries(names.map(name => [name, {type: 'secret'}]))},
  }
}

/**
 * Builds the root `config.json` of a Build Output tree for a `workflare.json`
 * manifest. Account settings come from the manifest only, never from the build.
 */
export function buildRootOutputConfig(project: WorkflareProject, packagedRoot: Record<string, unknown>, producerVersion: string): Record<string, unknown> {
  const {settings: _packagedSettings, ...base} = packagedRoot
  return {
    ...base,
    producer: {name: 'workflare', version: producerVersion},
    ...(project.accountId ? {settings: {accountId: project.accountId}} : {}),
  }
}
