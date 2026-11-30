---
trigger: always_on
---

# Task Runner: mise Only

## Rule
Use ONLY `mise` to run project tasks (`mise run <task>` or `mr <task>`). NEVER run `npm run` or `pnpm run` tasks.

## Correct
```bash
mise run prepare
mise run lint
mise run check
mise run test
mise run dev
mise run devx:serve
mise run build
mise run upgrade
mise run //sysadmin:tofu:validate
mise run //sysadmin:tofu:plan prod
```

## Wrong
```bash
npm run lint      # ❌
pnpm run test     # ❌
yarn build        # ❌
```

## Package Manager
- Use `pnpm` exclusively to manage dependencies (never pin versions when adding packages).
- Use `pnpm exec` or `pnpm dlx` instead of `npx`.

## File-Based Tasks
- Root tasks live in `.config/mise/tasks/`; module tasks live in `<module>/.config/mise/tasks/`.
- NEVER define tasks in `mise.toml` or `package.json` (`package.json` has NO `scripts` field).
