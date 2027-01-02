import {bindings, defineConfig, exports} from 'cf/config'

const WORKER_NAME = 'workflare'

export default defineConfig(ctx => {
  // Only declared bindings receive local values, so development declares the
  // variables that Tilt writes to `.dev.vars`. Production builds leave them
  // out: a declared secret is required at deploy time, and operators provision
  // them on their own schedule (`workflare deploy --secrets-file`, OpenTofu).
  const localSecret = ctx.mode === 'development' && bindings.secret()

  return {
    worker: {
      name: WORKER_NAME,
      compatibilityDate: '2026-11-27',
      compatibilityFlags: ['nodejs_compat'],
      entrypoint: './src/worker/index.ts',
      workersDev: false,
      previewUrls: false,
      observability: {enabled: true},
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*', '/ws/*', '/health'],
      },
      env: {
        ASSETS: bindings.assets(),
        ACCOUNT_DO: bindings.durableObject({worker: WORKER_NAME, exportName: 'AccountDO'}),
        WORKFLARE_CONFIG: localSecret,
        CF_ACCESS_TEAM_DOMAIN: localSecret,
        CF_ACCESS_AUD: localSecret,
        DEV_ACCESS_EMAIL: localSecret,
        ENVIRONMENT: localSecret,
      },
      exports: {
        AccountDO: exports.durableObject({storage: 'sqlite'}),
      },
    },
  }
})
