---
trigger: always_on
---

# Forbidden Destructive Commands

NEVER execute any of these commands without explicit user approval:

## Infrastructure
- `tofu apply` / `terraform apply` (including with `-chdir`)
- `tofu destroy` / `terraform destroy` (including with `-chdir`)
- `wrangler delete` / `aws` delete or destroy operations

## Git
- `git push --force` / `--force-with-lease` (in any position)
- `git reset --hard`
- `git clean -fd`
- `git commit --no-verify` / `--no-gpg-sign`

## System & Containers
- `rm -rf` (especially in `/`, `$HOME`, `/etc`, `.git`)
- `chmod -R 777`
- `chown -R`
- `docker system prune`

## Database
- `DROP DATABASE` / `DROP TABLE` / `TRUNCATE`
- `DELETE` or `UPDATE` without `WHERE`

If the user asks for any of these commands, ALWAYS confirm before executing.
