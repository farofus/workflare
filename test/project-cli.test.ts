import {execFileSync} from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {describe, expect, it} from 'vitest'

import {buildRuntimeWranglerConfig, interpolateEnvVars, parseWorkflareProject} from '@/shared/project'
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

describe('Workflare npm project manifest & CLI helpers', () => {
  it('interpolates environment variables and rejects missing variables', () => {
    const okRes = unwrapOk(interpolateEnvVars('{"password":"${MAIL_PW}"}', {MAIL_PW: 's3cr3t'}))
    expect(okRes).toBe('{"password":"s3cr3t"}')

    const errRes = unwrapErr(interpolateEnvVars('{"password":"${MISSING_PW}"}', {}))
    expect(errRes.code).toBe('CONFIG_ERROR')
    expect(errRes.message).toContain('MISSING_PW')
  })

  it('parses workflare.json and builds portable Wrangler configuration', () => {
    const project = unwrapOk(
      parseWorkflareProject(
        JSON.stringify({
          name: 'belevve-webmail',
          accountId: '${CF_ACC_ID}',
          customDomain: 'mail.belevve.com.br',
        }),
        {CF_ACC_ID: 'acc-123'},
      ),
    )

    expect(project.name).toBe('belevve-webmail')
    expect(project.accountId).toBe('acc-123')
    expect(project.workersDev).toBe(false)

    const wranglerCfg = buildRuntimeWranglerConfig(project, {
      workerMainPath: '/pkg/dist/workflare/index.js',
      clientAssetsDir: '/pkg/dist/client',
    })

    expect(wranglerCfg).toMatchObject({
      name: 'belevve-webmail',
      account_id: 'acc-123',
      main: '/pkg/dist/workflare/index.js',
      no_bundle: true,
      assets: {
        binding: 'ASSETS',
        directory: '/pkg/dist/client',
        not_found_handling: 'single-page-application',
      },
      migrations: [{tag: 'v1', new_sqlite_classes: ['AccountDO']}],
    })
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
    } finally {
      await fs.rm(tmpDir, {recursive: true, force: true})
    }
  })
})
