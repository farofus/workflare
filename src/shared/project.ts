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

export interface RuntimeWranglerPaths {
  workerMainPath: string
  clientAssetsDir: string
}

export function buildRuntimeWranglerConfig(project: WorkflareProject, paths: RuntimeWranglerPaths): Record<string, unknown> {
  const routes = project.routes?.map(r => ({
    pattern: r.pattern,
    ...(r.customDomain !== undefined ? {custom_domain: r.customDomain} : {}),
    ...(r.zoneName !== undefined ? {zone_name: r.zoneName} : {}),
  }))

  return {
    name: project.name,
    ...(project.accountId ? {account_id: project.accountId} : {}),
    main: paths.workerMainPath,
    no_bundle: true,
    compatibility_date: project.compatibilityDate,
    compatibility_flags: ['nodejs_compat'],
    workers_dev: project.workersDev,
    preview_urls: project.previewUrls,
    upload_source_maps: true,
    observability: {
      enabled: project.observability,
    },
    ...(routes && routes.length > 0 ? {routes} : {}),
    assets: {
      binding: 'ASSETS',
      directory: paths.clientAssetsDir,
      not_found_handling: 'single-page-application',
      run_worker_first: ['/api/*', '/ws/*', '/health'],
    },
    durable_objects: {
      bindings: [
        {
          name: 'ACCOUNT_DO',
          class_name: 'AccountDO',
        },
      ],
    },
    migrations: [
      {
        tag: 'v1',
        new_sqlite_classes: ['AccountDO'],
      },
    ],
  }
}
