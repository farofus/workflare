import {execFileSync, spawnSync} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {describe, expect, it} from 'vitest'

import {buildRootOutputConfig, buildWorkerOutputConfig, interpolateEnvVars, parseWorkerOutputConfig, parseWorkflareProject} from '@/shared/project'
import type {Result} from '@/shared/result'

function unwrapOk<T, E>(res: Result<T, E>): T {
  if (!res.ok) {
    throw new Error(`Expected OkResult, got ErrResult: ${JSON.stringify(res.error)}`)
  }
  return res.data
}

function unwrapErr<T, E>(res: Result<T, E>): E {
  if (res.ok) {
    throw new Error('Expected ErrResult, got OkResult')
  }
  return res.error
}

const BUILD_CONTEXT = {isPreview: false, mode: 'production'}

const PACKAGED_WORKER_CONFIG = {
  name: 'workflare',
  compatibilityDate: '2026-01-01',
  compatibilityFlags: ['nodejs_compat'],
  assets: {notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*', '/ws/*', '/health']},
  observability: {enabled: true},
  workersDev: false,
  previewUrls: false,
  env: {
    ASSETS: {type: 'assets'},
    ACCOUNT_DO: {type: 'durable-object', worker: 'workflare', exportName: 'AccountDO'},
  },
  exports: {AccountDO: {type: 'durable-object', storage: 'sqlite'}},
  manifest: {type: 'partial', mainModule: 'index.js', modules: {}},
}

describe('Workflare npm project manifest & CLI helpers', () => {
  it('interpolates environment variables and rejects missing variables', () => {
    const okRes = unwrapOk(interpolateEnvVars('{"password":"${MAIL_PW}"}', {MAIL_PW: 's3cr3t'}))
    expect(okRes).toBe('{"password":"s3cr3t"}')

    const errRes = unwrapErr(interpolateEnvVars('{"password":"${MISSING_PW}"}', {}))
    expect(errRes.code).toBe('CONFIG_ERROR')
    expect(errRes.message).toContain('MISSING_PW')
  })

  it('parses workflare.json and applies it to the packaged Worker configuration', () => {
    const project = unwrapOk(
      parseWorkflareProject(
        JSON.stringify({
          name: 'acme-webmail',
          accountId: '${CF_ACC_ID}',
          customDomain: 'mail.example.com',
          routes: [{pattern: 'mail.example.com', customDomain: true}, {pattern: 'example.com/mail/*', zoneName: 'example.com'}, {pattern: 'example.org/*'}],
        }),
        {CF_ACC_ID: 'acc-123'},
      ),
    )

    expect(project.name).toBe('acme-webmail')
    expect(project.accountId).toBe('acc-123')
    expect(project.workersDev).toBe(false)

    const packaged = unwrapOk(parseWorkerOutputConfig(JSON.stringify(PACKAGED_WORKER_CONFIG)))
    const workerCfg = buildWorkerOutputConfig(project, packaged)

    expect(workerCfg).toEqual({
      ...PACKAGED_WORKER_CONFIG,
      name: 'acme-webmail',
      compatibilityDate: '2026-11-27',
      domains: ['mail.example.com'],
      triggers: [
        {type: 'fetch', pattern: 'example.com/mail/*', zone: 'example.com'},
        {type: 'fetch', pattern: 'example.org/*'},
      ],
      env: {
        ASSETS: {type: 'assets'},
        ACCOUNT_DO: {type: 'durable-object', worker: 'acme-webmail', exportName: 'AccountDO'},
      },
    })

    const rootCfg = buildRootOutputConfig(
      project,
      {producer: {name: 'build-tool', version: '1.0.0'}, settings: {accountId: 'packaged'}, buildContext: BUILD_CONTEXT},
      '0.1.0',
    )
    expect(rootCfg).toEqual({
      producer: {name: 'workflare', version: '0.1.0'},
      settings: {accountId: 'acc-123'},
      buildContext: BUILD_CONTEXT,
    })
  })

  it('leaves routing and the account to the platform when the manifest omits them', () => {
    const project = unwrapOk(parseWorkflareProject(JSON.stringify({name: 'acme-webmail', customDomain: 'mail.example.com'}), {}))
    const packaged = unwrapOk(parseWorkerOutputConfig(JSON.stringify({...PACKAGED_WORKER_CONFIG, domains: ['packaged.example.com']})))

    const workerCfg = buildWorkerOutputConfig(project, packaged)
    expect(workerCfg).not.toHaveProperty('domains')
    expect(workerCfg).not.toHaveProperty('triggers')

    const rootCfg = buildRootOutputConfig(project, {settings: {accountId: 'packaged'}, buildContext: BUILD_CONTEXT}, '0.1.0')
    expect(rootCfg).not.toHaveProperty('settings')
  })

  it('rejects a packaged Worker configuration without a name', () => {
    const errRes = unwrapErr(parseWorkerOutputConfig(JSON.stringify({env: {}})))
    expect(errRes.code).toBe('CONFIG_ERROR')
  })

  it('scaffolds and validates a consumer project via CLI', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'workflare-cli-test-'))
    try {
      const repoRoot = path.resolve(import.meta.dirname, '..')
      const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx')
      const cliEntry = path.join(repoRoot, 'src/cli/index.ts')

      execFileSync(tsxBin, [cliEntry, 'init', '--dir', tmpDir, '--name', 'acme-mail'], {
        cwd: repoRoot,
      })

      const checkOutput = execFileSync(tsxBin, [cliEntry, 'check', '--project', path.join(tmpDir, 'workflare.json')], {
        cwd: repoRoot,
        env: {...process.env, WORKFLARE_HELLO_PASSWORD: 'test-password-123'},
        encoding: 'utf8',
      })

      expect(checkOutput).toContain('service="acme-mail"')
      expect(checkOutput).toContain('1 account(s), 1 authorized user(s)')

      const printedConfig = execFileSync(tsxBin, [cliEntry, 'print-config', '--project', path.join(tmpDir, 'workflare.json')], {
        cwd: repoRoot,
        encoding: 'utf8',
      })
      expect(JSON.parse(printedConfig)).toMatchObject({
        name: 'acme-mail',
        env: {ACCOUNT_DO: {type: 'durable-object', worker: 'acme-mail', exportName: 'AccountDO'}},
        exports: {AccountDO: {type: 'durable-object', storage: 'sqlite'}},
      })
    } finally {
      await fs.rm(tmpDir, {recursive: true, force: true})
    }
  })

  // `cf deploy --dry-run` reads the generated Build Output the way a real
  // deploy does, but sends no API request and needs no credentials.
  it('generates a deployable project that the Cloudflare CLI accepts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'workflare-cli-test-'))
    try {
      const repoRoot = path.resolve(import.meta.dirname, '..')
      const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx')
      const cliEntry = path.join(repoRoot, 'src/cli/index.ts')
      const {CLOUDFLARE_ACCOUNT_ID: _accountId, CLOUDFLARE_API_TOKEN: _apiToken, ...env} = process.env

      execFileSync(tsxBin, [cliEntry, 'init', '--dir', tmpDir, '--name', 'acme-mail'], {cwd: repoRoot})
      const deploy = spawnSync(tsxBin, [cliEntry, 'deploy', '--project', path.join(tmpDir, 'workflare.json'), '--no-secrets', '--dry-run'], {
        cwd: repoRoot,
        env: {...env, CI: 'true'},
        encoding: 'utf8',
      })

      // The Cloudflare CLI reports on stderr, the Workflare CLI on stdout.
      expect(deploy.stderr).toContain('env.ACCOUNT_DO (AccountDO, defined in acme-mail)')
      expect(deploy.stderr).toContain('env.ASSETS')
      expect(deploy.stdout).toContain('"acme-mail" dry-run validated successfully')
      expect(deploy.status).toBe(0)
    } finally {
      await fs.rm(tmpDir, {recursive: true, force: true})
    }
  }, 60_000)
})
