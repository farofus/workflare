import fs from 'node:fs/promises'
import path from 'node:path'

import {z} from 'zod'

import {WorkflareConfigSchema} from '@/shared/config'
import {createLogger} from '@/shared/logger'
import {WorkflareProjectSchema} from '@/shared/project'

const log = createLogger('generate-schema')

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dirname, '../..')

  const configSchema = z.toJSONSchema(WorkflareConfigSchema, {
    target: 'draft-2020-12',
  })
  const configSchemaPath = path.join(repoRoot, 'workflare-config.schema.json')
  await fs.writeFile(configSchemaPath, `${JSON.stringify(configSchema, undefined, 2)}\n`, 'utf8')

  const projectSchema = z.toJSONSchema(WorkflareProjectSchema, {
    target: 'draft-2020-12',
  })
  const projectSchemaPath = path.join(repoRoot, 'workflare-project.schema.json')
  await fs.writeFile(projectSchemaPath, `${JSON.stringify(projectSchema, undefined, 2)}\n`, 'utf8')

  log.info('Generated Workflare JSON schemas', {configSchemaPath, projectSchemaPath})
}

await main()
