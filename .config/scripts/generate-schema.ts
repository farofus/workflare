import fs from 'node:fs/promises'
import path from 'node:path'

import {z} from 'zod'

import {WorkflareConfigSchema} from '@/shared/config'
import {createLogger} from '@/shared/logger'

const log = createLogger('generate-schema')

async function main(): Promise<void> {
  const jsonSchema = z.toJSONSchema(WorkflareConfigSchema, {
    target: 'draft-2020-12',
  })
  const outputPath = path.resolve(import.meta.dirname, '../../workflare-config.schema.json')
  await fs.writeFile(outputPath, `${JSON.stringify(jsonSchema, undefined, 2)}\n`, 'utf8')
  log.info('Generated workflare-config.schema.json', {outputPath})
}

await main()
