#!/usr/bin/env node
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {parseArgs} from 'node:util'

import {hasPackagedBuildOutput, loadProjectWorkerConfig, resolvePackagedPaths, runCf, servePreview, writeProjectBuildOutput} from '@/cli/build-output'
import {resolveSecretsBundle} from '@/cli/secrets'
import {parseWorkflareConfig} from '@/shared/config'
import {parseWorkflareProject, type WorkflareProject} from '@/shared/project'
import {err, ok, type Result} from '@/shared/result'

function writeOut(line: string): void {
  process.stdout.write(`${line}\n`)
}

function writeErr(line: string): void {
  process.stderr.write(`${line}\n`)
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
  if (!hasPackagedBuildOutput(packaged)) {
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

async function cmdPrintConfig(projectFlag: string): Promise<number> {
  const packaged = resolvePackagedPaths()
  const loaded = await loadProjectFromDisk(projectFlag)
  if (!loaded.ok) {
    writeErr(`✖ ${loaded.error.message}`)
    return 1
  }
  const workerConfig = await loadProjectWorkerConfig(loaded.data.project, packaged)
  if (!workerConfig.ok) {
    writeErr(`✖ ${workerConfig.error.message}`)
    return 1
  }
  writeOut(JSON.stringify(workerConfig.data, undefined, 2))
  return 0
}

async function cmdDeploy(projectFlag: string, secretsFileFlag: string | undefined, noSecrets: boolean, dryRun: boolean, force: boolean): Promise<number> {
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
    const written = await writeProjectBuildOutput(tmpDir, project, packaged)
    if (!written.ok) {
      writeErr(`✖ ${written.error.message}`)
      return 1
    }

    // Secrets travel with the Worker version, so the new code never runs
    // without them. A dry run validates the file and uploads nothing.
    const deployArgs = ['deploy', '--prebuilt', ...(dryRun ? ['--dry-run'] : []), ...(force ? ['--force'] : [])]
    if (secretsRes.data) {
      const secretsJsonPath = path.join(tmpDir, 'secrets.json')
      await fsp.writeFile(secretsJsonPath, JSON.stringify(secretsRes.data), {mode: 0o600})
      deployArgs.push('--secrets-file', secretsJsonPath)
    }

    writeOut(
      `==> Deploying Workflare v${packaged.version} to Worker "${project.name}"${secretsRes.data ? ' with secrets' : ''}${dryRun ? ' (dry-run)' : ''}...`,
    )
    // The manifest decides the account: cf refuses to deploy when
    // CLOUDFLARE_ACCOUNT_ID names a different one.
    const deployStatus = runCf(deployArgs, tmpDir, project.accountId ? {CLOUDFLARE_ACCOUNT_ID: project.accountId} : {})
    if (deployStatus !== 0) {
      return deployStatus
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

  const portNumber = Number(port)
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    writeErr(`✖ Invalid --port: ${port}`)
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
  // The dev server can end the process on a signal before `finally` runs.
  process.once('exit', () => fs.rmSync(tmpDir, {recursive: true, force: true}))

  try {
    // The local runtime reads declared secrets from the process environment,
    // so the configuration never touches the disk.
    const localEnv: Record<string, string> = {}
    if (secretsRes.data) {
      const cfgRes = parseWorkflareConfig(secretsRes.data.WORKFLARE_CONFIG)
      localEnv['ENVIRONMENT'] = 'development'
      localEnv['DEV_ACCESS_EMAIL'] = devUser ?? (cfgRes.ok ? Object.keys(cfgRes.data.users)[0] : undefined) ?? 'dev@localhost'
      localEnv['WORKFLARE_CONFIG'] = secretsRes.data.WORKFLARE_CONFIG
    }

    const written = await writeProjectBuildOutput(tmpDir, project, packaged, Object.keys(localEnv))
    if (!written.ok) {
      writeErr(`✖ ${written.error.message}`)
      return 1
    }

    Object.assign(process.env, localEnv)
    return await servePreview(tmpDir, portNumber)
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
  deploy                  Deploy pre-built Worker + SPA + AccountDO via the Cloudflare CLI (cf)
  dev                     Run the pre-built bundle in the local Workers runtime
  print-config            Output the generated Worker configuration (JSON)

Options:
  -p, --project <path>       Path to workflare.json (default: ./workflare.json)
  -s, --secrets-file <path>  JSON file containing WORKFLARE_CONFIG (+ optional CF_ACCESS_*)
      --no-secrets           Deploy code/assets only without uploading Worker secrets
      --dry-run              Validate the deployment bundle without publishing
      --force                Overwrite files on 'init'; on 'deploy', upload despite
                             conflicting remote Worker changes (non-interactive runs)
      --dir <dir>            Target directory for 'init' (default: .)
      --name <name>          Worker service name for 'init' (default: workflare)
      --port <port>          Local dev port for 'dev' (default: 3120)
      --dev-user <email>     Simulated Zero Trust user email for 'dev'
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
    case 'print-config':
      exitCode = await cmdPrintConfig(values.project)
      break
    case 'print-wrangler-config':
      writeErr("⚠ 'print-wrangler-config' is deprecated: Workflare deploys with the Cloudflare CLI (cf). Use 'print-config'.")
      exitCode = await cmdPrintConfig(values.project)
      break
    case 'deploy':
      exitCode = await cmdDeploy(values.project, values['secrets-file'], values['no-secrets'], values['dry-run'], values.force)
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
