module.exports = {
  packageManager: 'pnpm',
  root: true,
  target: 'minor',
  peer: true,
  format: ['group'],
  // Minimum release age in days (mirrors minimumReleaseAge: 1440 in pnpm-workspace.yaml)
  cooldown: 1,
  filterResults: name => {
    if (name === '@cloudflare/workers-types') return false
    return true
  },
}
