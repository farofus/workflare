#!/usr/bin/env node
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import {createRequire} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {parseArgs} from 'node:util'

import {parseWorkflareConfig} from '@/shared/config'
import {buildRuntimeWranglerConfig, interpolateEnvVars, parseWorkflareProject, type WorkflareProject} from '@/shared/project'
import {err, ok, type Result} from '@/shared/result'

function writeOut(line: string): void {
  process.stdout.write(`${line}\n`)
}

function writeErr(line: string): void {
  process.stderr.write(`${line}\n`)
}

function resolvePackageRoot(): string {
  return path.resolve(import.meta.dirname, '../..')
}

function resolvePackagedPaths(): {packageRoot: string; workerMainPath: string; clientAssetsDir: string; version: string} {
  const packageRoot = resolvePackageRoot()
  const pkgJsonRaw = fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')
  const pkgJson = JSON.parse(pkgJsonRaw) as {version?: string}
  return {
    packageRoot,
    workerMainPath: path.join(packageRoot, 'dist/workflare/index.js'),
    clientAssetsDir: path.join(packageRoot, 'dist/client'),
    version: pkgJson.version ?? '0.1.0',
  }
}

function resolveWranglerBin(): string {
  const req = createRequire(import.meta.url)
  let dir = path.dirname(req.resolve('wrangler'))
  while (dir !== path.dirname(dir)) {
    const pkgPath = path.join(dir, 'package.json')
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {name?: string; bin?: Record<string, string>}
      if (pkg.name === 'wrangler' && pkg.bin?.['wrangler']) {
        return path.resolve(dir, pkg.bin['wrangler'])
      }
    }
    dir = path.dirname(dir)
  }
  throw new Error('Unable to locate wrangler CLI binary')
}

function runWrangler(args: string[], cwd: string): number {
  const wranglerBin = resolveWranglerBin()
  const result = spawnSync(process.execPath, [wranglerBin, ...args], {
    cwd,
    stdio: 'inherit',
    env: process.env,
  })
  return result.status ?? 1
}

interface ResolvedSecretsBundle {
  WORKFLARE_CONFIG: string
  CF_ACCESS_TEAM_DOMAIN?: string
  CF_ACCESS_AUD?: string
}

async function loadProjectFromDisk(projectFilePath: string): Promise<Result<{project: WorkflareProject; projectDir: string}>> {
  const absPath = path.resolve(projectFilePath)
  if (!fs.existsSync(absPath)) {
    return err('NOT_FOUND', `Project file not found: ${absPath}`)
  }
  const raw = await fsp.readFile(absPath, 'utf8')
  const parsed = parseWorkflareProject(raw)
  if (!parsed.ok) {
    return parsed
  }
  return ok({project: parsed.data, projectDir: path.dirname(absPath)})
}

async function resolveSecretsBundle(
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

async function cmdInit(dirArg: string | undefined, nameArg: string | undefined, force: boolean): Promise<number> {
  const targetDir = path.resolve(dirArg ?? '.')
  await fsp.mkdir(targetDir, {recursive: true})

  const projectPath = path.join(targetDir, 'workflare.json')
  const configPath = path.join(targetDir, 'workflare.config.json')

  if (!force && (fs.existsSync(projectPath) || fs.existsSync(configPath))) {
    writeErr('✖ workflare.json or workflare.config.json already exists (pass --force to overwrite)')
    return 1
  }

  const workerName = nameArg ?? 'workflare'
  const projectJson = {
    $schema: './node_modules/workflare/workflare-project.schema.json',
    name: workerName,
    customDomain: 'mail.example.com',
    workersDev: false,
    previewUrls: false,
    compatibilityDate: '2026-11-27',
    observability: true,
    configFile: './workflare.config.json',
  }

  const sampleConfig = {
    $schema: './node_modules/workflare/workflare-config.schema.json',
    servers: {
      migadu: {
        imap: {host: 'imap.migadu.com', port: 993, tls: true},
        smtp: {host: 'smtp.migadu.com', port: 465, tls: true},
        dav: {url: 'https://cdav.migadu.com'},
      },
    },
    accounts: {
      'hello@example.com': {
        server: 'migadu',
        password: '${WORKFLARE_HELLO_PASSWORD}',
        displayName: 'Team Inbox',
        color: '#e06d53',
        identities: [],
      },
    },
    users: {
      'you@example.com': {
        'hello@example.com': 'admin',
      },
    },
  }

  await fsp.writeFile(projectPath, `${JSON.stringify(projectJson, undefined, 2)}\n`, 'utf8')
  await fsp.writeFile(configPath, `${JSON.stringify(sampleConfig, undefined, 2)}\n`, 'utf8')
  writeOut(`✓ Created ${projectPath}`)
  writeOut(`✓ Created ${configPath}`)
  return 0
}

async function cmdCheck(projectFlag: string, secretsFileFlag?: string): Promise<number> {
  const packaged = resolvePackagedPaths()
  if (!fs.existsSync(packaged.workerMainPath) || !fs.existsSync(path.join(packaged.clientAssetsDir, 'index.html'))) {
    writeErr(`✖ Packaged Workflare build artifacts missing under ${packaged.packageRoot}/dist`)
    return 1
  }

  const loaded = await loadProjectFromDisk(projectFlag)
  if (!loaded.ok) {
    writeErr(`✖ ${loaded.error.message}`)
    if (loaded.error.details) writeErr(JSON.stringify(loaded.error.details, undefined, 2))
    return 1
  }

  const {project, projectDir} = loaded.data
  writeOut(`✓ Project manifest valid: service="${project.name}"${project.customDomain ? ` domain="${project.customDomain}"` : ''}`)

  const secretsRes = await resolveSecretsBundle(project, projectDir, secretsFileFlag)
  if (!secretsRes.ok) {
    writeErr(`✖ ${secretsRes.error.message}`)
    if (secretsRes.error.details) writeErr(JSON.stringify(secretsRes.error.details, undefined, 2))
    return 1
  }

  if (secretsRes.data) {
    const cfgRes = parseWorkflareConfig(secretsRes.data.WORKFLARE_CONFIG)
    if (cfgRes.ok) {
      const accountCount = Object.keys(cfgRes.data.accounts).length
      const userCount = Object.keys(cfgRes.data.users).length
      writeOut(`✓ WORKFLARE_CONFIG valid: ${accountCount} account(s), ${userCount} authorized user(s)`)
    }
  } else {
    writeOut('ℹ️  No local WORKFLARE_CONFIG provided (secrets managed externally via OpenTofu or --secrets-file)')
  }

  return 0
}

async function cmdPrintWranglerConfig(projectFlag: string): Promise<number> {
  const packaged = resolvePackagedPaths()
  const loaded = await loadProjectFromDisk(projectFlag)
  if (!loaded.ok) {
    writeErr(`✖ ${loaded.error.message}`)
    return 1
  }
  const wranglerConfig = buildRuntimeWranglerConfig(loaded.data.project, packaged)
  writeOut(JSON.stringify(wranglerConfig, undefined, 2))
  return 0
}

async function cmdDeploy(projectFlag: string, secretsFileFlag: string | undefined, noSecrets: boolean, dryRun: boolean): Promise<number> {
  const packaged = resolvePackagedPaths()
  const loaded = await loadProjectFromDisk(projectFlag)
  if (!loaded.ok) {
    writeErr(`✖ ${loaded.error.message}`)
    if (loaded.error.details) writeErr(JSON.stringify(loaded.error.details, undefined, 2))
    return 1
  }

  const {project, projectDir} = loaded.data
  const secretsRes = noSecrets ? ok(undefined) : await resolveSecretsBundle(project, projectDir, secretsFileFlag)
  if (!secretsRes.ok) {
    writeErr(`✖ ${secretsRes.error.message}`)
    if (secretsRes.error.details) writeErr(JSON.stringify(secretsRes.error.details, undefined, 2))
    return 1
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'workflare-deploy-'))
  await fsp.chmod(tmpDir, 0o700)

  try {
    const wranglerCfgPath = path.join(tmpDir, 'wrangler.json')
    const wranglerCfg = buildRuntimeWranglerConfig(project, packaged)
    await fsp.writeFile(wranglerCfgPath, `${JSON.stringify(wranglerCfg, undefined, 2)}\n`, {mode: 0o600})

    const deployArgs = ['deploy', '--config', wranglerCfgPath, ...(dryRun ? ['--dry-run'] : [])]
    writeOut(`==> Deploying Workflare v${packaged.version} to Worker "${project.name}"${dryRun ? ' (dry-run)' : ''}...`)
    const deployStatus = runWrangler(deployArgs, projectDir)
    if (deployStatus !== 0) {
      return deployStatus
    }

    if (!dryRun && !noSecrets && secretsRes.data) {
      const secretsJsonPath = path.join(tmpDir, 'secrets.json')
      await fsp.writeFile(secretsJsonPath, JSON.stringify(secretsRes.data), {mode: 0o600})
      writeOut(`==> Synchronizing secrets to Worker "${project.name}"...`)
      const secretStatus = runWrangler(['secret', 'bulk', secretsJsonPath, '--config', wranglerCfgPath], projectDir)
      if (secretStatus !== 0) {
        return secretStatus
      }
    }

    writeOut(`✓ Workflare "${project.name}" ${dryRun ? 'dry-run validated' : 'deployed'} successfully`)
    return 0
  } finally {
    await fsp.rm(tmpDir, {recursive: true, force: true})
  }
}

async function cmdDev(projectFlag: string, secretsFileFlag: string | undefined, port: string, devUser?: string): Promise<number> {
  const packaged = resolvePackagedPaths()
  const loaded = await loadProjectFromDisk(projectFlag)
  if (!loaded.ok) {
    writeErr(`✖ ${loaded.error.message}`)
    return 1
  }

  const {project, projectDir} = loaded.data
  const secretsRes = await resolveSecretsBundle(project, projectDir, secretsFileFlag)
  if (!secretsRes.ok) {
    writeErr(`✖ ${secretsRes.error.message}`)
    return 1
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'workflare-dev-'))
  await fsp.chmod(tmpDir, 0o700)

  try {
    const wranglerCfgPath = path.join(tmpDir, 'wrangler.json')
    const wranglerCfg = buildRuntimeWranglerConfig(project, packaged)
    await fsp.writeFile(wranglerCfgPath, `${JSON.stringify(wranglerCfg, undefined, 2)}\n`, {mode: 0o600})

    if (secretsRes.data) {
      const cfgRes = parseWorkflareConfig(secretsRes.data.WORKFLARE_CONFIG)
      const fallbackUser = devUser ?? (cfgRes.ok ? Object.keys(cfgRes.data.users)[0] : undefined) ?? 'dev@localhost'
      const devVarsLines = ['ENVIRONMENT=development', `DEV_ACCESS_EMAIL=${fallbackUser}`, `WORKFLARE_CONFIG=${secretsRes.data.WORKFLARE_CONFIG}`]
      await fsp.writeFile(path.join(tmpDir, '.dev.vars'), `${devVarsLines.join('\n')}\n`, {mode: 0o600})
    }

    return runWrangler(['dev', '--config', wranglerCfgPath, '--port', port], tmpDir)
  } finally {
    await fsp.rm(tmpDir, {recursive: true, force: true})
  }
}

function printHelp(version: string): void {
  writeOut(`workflare v${version} — Cloudflare-native Email, Contacts & Calendar workspace CLI

Usage:
  workflare <command> [options]

Commands:
  init                    Scaffold workflare.json and workflare.config.json
  check                   Validate workflare.json, packaged bundle, and WORKFLARE_CONFIG
  deploy                  Deploy pre-built Worker + SPA + AccountDO via Wrangler
  dev                     Run local Wrangler dev server from pre-built bundle
  print-wrangler-config   Output generated Wrangler JSON configuration

Options:
  -p, --project <path>       Path to workflare.json (default: ./workflare.json)
  -s, --secrets-file <path>  JSON file containing WORKFLARE_CONFIG (+ optional CF_ACCESS_*)
      --no-secrets           Deploy code/assets only without uploading Worker secrets
      --dry-run              Validate Wrangler deployment bundle without publishing
      --dir <dir>            Target directory for 'init' (default: .)
      --name <name>          Worker service name for 'init' (default: workflare)
      --port <port>          Local dev port for 'dev' (default: 3120)
      --dev-user <email>     Simulated Zero Trust user email for 'dev'
      --force                Overwrite existing files on 'init'
  -v, --version              Print version
  -h, --help                 Print help`)
}

async function main(): Promise<void> {
  const {version} = resolvePackagedPaths()
  const {values, positionals} = parseArgs({
    allowPositionals: true,
    options: {
      project: {type: 'string', short: 'p', default: './workflare.json'},
      'secrets-file': {type: 'string', short: 's'},
      'no-secrets': {type: 'boolean', default: false},
      'dry-run': {type: 'boolean', default: false},
      dir: {type: 'string'},
      name: {type: 'string'},
      port: {type: 'string', default: '3120'},
      'dev-user': {type: 'string'},
      force: {type: 'boolean', default: false},
      version: {type: 'boolean', short: 'v', default: false},
      help: {type: 'boolean', short: 'h', default: false},
    },
  })

  if (values.version) {
    writeOut(version)
    return
  }

  const cmd = positionals[0]
  if (values.help || !cmd || cmd === 'help') {
    printHelp(version)
    return
  }

  let exitCode = 0
  switch (cmd) {
    case 'init':
      exitCode = await cmdInit(values.dir, values.name, values.force)
      break
    case 'check':
      exitCode = await cmdCheck(values.project, values['secrets-file'])
      break
    case 'print-wrangler-config':
      exitCode = await cmdPrintWranglerConfig(values.project)
      break
    case 'deploy':
      exitCode = await cmdDeploy(values.project, values['secrets-file'], values['no-secrets'], values['dry-run'])
      break
    case 'dev':
      exitCode = await cmdDev(values.project, values['secrets-file'], values.port, values['dev-user'])
      break
    default:
      writeErr(`✖ Unknown command: ${cmd}`)
      printHelp(version)
      exitCode = 1
  }

  if (exitCode !== 0) {
    process.exitCode = exitCode
  }
}

await main()
