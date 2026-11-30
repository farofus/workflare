import {execFileSync} from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

import {build} from 'vite'

import {createLogger} from '@/shared/logger'

const log = createLogger('build-package')

async function sanitizeWranglerManifest(repoRoot: string): Promise<void> {
  const wranglerManifestPath = path.join(repoRoot, 'dist/workflare/wrangler.json')
  const raw = await fs.readFile(wranglerManifestPath, 'utf8')
  const parsed = JSON.parse(raw) as Record<string, unknown>
  delete parsed['configPath']
  delete parsed['userConfigPath']
  await fs.writeFile(wranglerManifestPath, `${JSON.stringify(parsed, undefined, 2)}\n`, 'utf8')
}

async function buildNodeTarget(repoRoot: string, entryRel: string, outDirRel: string): Promise<void> {
  await build({
    configFile: false,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@': path.join(repoRoot, 'src'),
      },
    },
    build: {
      ssr: path.join(repoRoot, entryRel),
      outDir: path.join(repoRoot, outDirRel),
      emptyOutDir: true,
      target: 'node22',
      sourcemap: false,
      rolldownOptions: {
        external: [/^node:/, 'zod', 'wrangler'],
        output: {
          entryFileNames: 'index.js',
          format: 'esm',
        },
      },
    },
  })
}

async function emitConfigTypes(repoRoot: string): Promise<void> {
  const tmpTsconfigPath = path.join(repoRoot, '.tmp/tsconfig.package-dts.json')
  await fs.mkdir(path.dirname(tmpTsconfigPath), {recursive: true})
  await fs.writeFile(
    tmpTsconfigPath,
    JSON.stringify(
      {
        extends: '../tsconfig.json',
        compilerOptions: {
          noEmit: false,
          declaration: true,
          emitDeclarationOnly: true,
          allowImportingTsExtensions: false,
          outDir: '../dist/types-tmp',
          rootDir: '../src',
        },
        include: ['../src/shared/result.ts', '../src/shared/config.ts', '../src/shared/project.ts', '../src/shared/package-exports.ts'],
      },
      undefined,
      2,
    ),
    'utf8',
  )

  const tscBin = path.join(repoRoot, 'node_modules/.bin/tsc')
  execFileSync(tscBin, ['-p', tmpTsconfigPath], {cwd: repoRoot, stdio: 'inherit'})

  const typesTmpDir = path.join(repoRoot, 'dist/types-tmp/shared')
  const outConfigDir = path.join(repoRoot, 'dist/config')
  for (const file of ['result.d.ts', 'config.d.ts', 'project.d.ts', 'package-exports.d.ts']) {
    const rawDts = await fs.readFile(path.join(typesTmpDir, file), 'utf8')
    const rewritten = rawDts.replaceAll("from '@/shared/", "from './")
    const targetName = file === 'package-exports.d.ts' ? 'index.d.ts' : file
    await fs.writeFile(path.join(outConfigDir, targetName), rewritten, 'utf8')
  }

  await fs.rm(path.join(repoRoot, 'dist/types-tmp'), {recursive: true, force: true})
  await fs.rm(tmpTsconfigPath, {force: true})
}

async function main(): Promise<void> {
  const repoRoot = path.resolve(import.meta.dirname, '../..')

  await sanitizeWranglerManifest(repoRoot)
  await buildNodeTarget(repoRoot, 'src/cli/index.ts', 'dist/cli')
  await buildNodeTarget(repoRoot, 'src/shared/package-exports.ts', 'dist/config')

  const cliOutPath = path.join(repoRoot, 'dist/cli/index.js')
  const cliBody = await fs.readFile(cliOutPath, 'utf8')
  if (!cliBody.startsWith('#!/usr/bin/env node')) {
    await fs.writeFile(cliOutPath, `#!/usr/bin/env node\n${cliBody}`, 'utf8')
  }
  await fs.chmod(cliOutPath, 0o755)

  await emitConfigTypes(repoRoot)
  log.info('Built CLI (dist/cli/index.js) and package exports (dist/config/)')
}

await main()
