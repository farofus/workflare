export interface WorkerEnv {
  ASSETS: Fetcher
  ACCOUNT_DO: DurableObjectNamespace
  WORKFLARE_CONFIG?: string
  CF_ACCESS_TEAM_DOMAIN?: string
  CF_ACCESS_AUD?: string
  DEV_ACCESS_EMAIL?: string
  ENVIRONMENT?: string
}
