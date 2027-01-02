---
trigger: always_on
---

# Forbidden Destructive Commands

NEVER execute any of these commands without explicit user approval:

## Infrastructure
- `tofu apply` / `terraform apply` (including with `-chdir`)
- `tofu destroy` / `terraform destroy` (including with `-chdir`)
- `cf deploy` (also through `mise run deploy` or `workflare deploy`) / `cf workers versions create` / `cf workers delete` (and any other `cf` command that changes or deletes remote Cloudflare resources) / `aws` delete or destroy operations
- `pnpm publish`

## Git
- `git push --force` / `--force-with-lease` (in any position)
- `git reset --hard`
- `git clean -fd`
- `git commit --no-verify` / `--no-gpg-sign`

## System & Containers
- `rm -rf` (especially in `/`, `$HOME`, `/etc`, `.git`)
- `sudo`
- `chmod -R 777`
- `chown -R`
- `docker system prune`

## Database
- `DROP DATABASE` / `DROP TABLE` / `TRUNCATE`
- `DELETE` or `UPDATE` without `WHERE`

If the user asks for any of these commands, ALWAYS confirm before executing.
