import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'

import {
  buildRootOutputConfig,
  buildWorkerOutputConfig,
  declareLocalSecrets,
  parseWorkerOutputConfig,
  type WorkerOutputConfig,
  type WorkflareProject,
} from '@/shared/project'
import {err, ok, type Result} from '@/shared/result'

/** Where `cf` and the Cloudflare Vite plugin read a Build Output tree, relative to the project root. */
const BUILD_OUTPUT_DIR = '.cloudflare/output/v1'
const ROOT_CONFIG_FILE = 'config.json'
const WORKER_CONFIG_FILE = 'workers/default/worker.config.json'
const WORKER_ASSETS_INDEX = 'workers/default/assets/index.html'

export interface PackagedPaths {
  packageRoot: string
  /** The Build Output tree (`v1/`) that ships inside the npm package. */
  buildOutputDir: string
  version: string
}

export function resolvePackagedPaths(): PackagedPaths {
  const packageRoot = path.resolve(import.meta.dirname, '../..')
  const pkgJson = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {version?: string}
  return {
    packageRoot,
    buildOutputDir: path.join(packageRoot, 'dist/build-output/v1'),
    version: pkgJson.version ?? '0.1.0',
  }
}

export function hasPackagedBuildOutput(packaged: PackagedPaths): boolean {
  return [ROOT_CONFIG_FILE, WORKER_CONFIG_FILE, WORKER_ASSETS_INDEX].every(file => fs.existsSync(path.join(packaged.buildOutputDir, file)))
}

export async function loadProjectWorkerConfig(project: WorkflareProject, packaged: PackagedPaths): Promise<Result<WorkerOutputConfig>> {
  const workerConfigPath = path.join(packaged.buildOutputDir, WORKER_CONFIG_FILE)
  if (!fs.existsSync(workerConfigPath)) {
    return err('NOT_FOUND', `Packaged Workflare build artifacts missing under ${packaged.packageRoot}/dist`)
  }
  const parsed = parseWorkerOutputConfig(await fsp.readFile(workerConfigPath, 'utf8'))
  if (!parsed.ok) return parsed
  return ok(buildWorkerOutputConfig(project, parsed.data))
}

/**
 * Materializes a deployable project in `projectRoot`: the packaged bundle and
 * assets, plus the Worker and root configs rewritten for the manifest. Files
 * are copied because Build Output readers reject symlinks. `localSecrets` are
 * for local runs only (see `declareLocalSecrets`).
 */
export async function writeProjectBuildOutput(
  projectRoot: string,
  project: WorkflareProject,
  packaged: PackagedPaths,
  localSecrets: readonly string[] = [],
): Promise<Result<void>> {
  const workerConfig = await loadProjectWorkerConfig(project, packaged)
  if (!workerConfig.ok) return workerConfig

  const outputDir = path.join(projectRoot, BUILD_OUTPUT_DIR)
  await fsp.mkdir(path.dirname(outputDir), {recursive: true})
  await fsp.cp(packaged.buildOutputDir, outputDir, {recursive: true})

  const packagedRoot = JSON.parse(await fsp.readFile(path.join(packaged.buildOutputDir, ROOT_CONFIG_FILE), 'utf8')) as Record<string, unknown>
  const rootConfig = buildRootOutputConfig(project, packagedRoot, packaged.version)
  await fsp.writeFile(path.join(outputDir, ROOT_CONFIG_FILE), `${JSON.stringify(rootConfig)}\n`, 'utf8')
  await fsp.writeFile(path.join(outputDir, WORKER_CONFIG_FILE), `${JSON.stringify(declareLocalSecrets(workerConfig.data, localSecrets))}\n`, 'utf8')
  return ok(undefined)
}

function resolveCfBin(): string {
  const req = createRequire(import.meta.url)
  const pkgPath = req.resolve('cf/package.json')
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {bin?: Record<string, string>}
  const bin = pkg.bin?.['cf']
  if (!bin) {
    throw new Error('Unable to locate the cf CLI binary')
  }
  return path.resolve(path.dirname(pkgPath), bin)
}

/** Runs the Cloudflare CLI (`cf`) in `cwd`, which must be the root of a Build Output tree. */
export function runCf(args: string[], cwd: string, env: Record<string, string> = {}): number {
  const result = spawnSync(process.execPath, [resolveCfBin(), ...args], {
    cwd,
    stdio: 'inherit',
    env: {...process.env, ...env},
  })
  return result.status ?? 1
}

/**
 * Serves the Build Output tree in `projectRoot` in the local Workers runtime
 * until the process is interrupted. Declared secrets take their values from
 * the process environment.
 */
export async function servePreview(projectRoot: string, port: number): Promise<number> {
  const [{preview}, {cloudflare}] = await Promise.all([import('vite'), import('@cloudflare/vite-plugin')])
  const server = await preview({
    root: projectRoot,
    configFile: false,
    plugins: [cloudflare()],
    preview: {port, strictPort: true},
  })
  server.printUrls()

  await new Promise<void>(resolve => {
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })
  await server.close()
  return 0
}
