# Workflare local development environment (modeled on biblebox):
# `mise run dev` (`tilt up`) starts local Stalwart (IMAP/SMTP/CalDAV/CardDAV),
# seeds test mailboxes + sample threads, materializes `.dev.vars`, and runs Vite + Worker.

docker_compose('./docker-compose.yml')

dc_resource('stalwart', labels=['01-infra'], links=['http://localhost:3880'])

watch_file('mise.toml')
watch_file('mise.local.toml')

MISE_ENV = decode_json(str(local('mise env --json', quiet=True)))

local_resource(
    'devx-seed',
    cmd='mise run devx:seed',
    env=MISE_ENV,
    deps=['.config/scripts/seed-local.ts'],
    resource_deps=['stalwart'],
    labels=['02-setup'],
)

local_resource(
    'devx-vars',
    cmd='mise run devx:vars',
    env=MISE_ENV,
    labels=['02-setup'],
)

load('ext://uibutton', 'cmd_button', 'location')

cmd_button(
    'reseed',
    argv=['mise', 'run', 'devx:seed'],
    resource='devx-seed',
    icon_name='replay',
    text='re-seed mail',
)

cmd_button(
    'compose-down',
    argv=['docker', 'compose', 'down'],
    location=location.NAV,
    icon_name='power_settings_new',
    text='compose down',
    requires_confirmation=True,
)

local_resource(
    'workflare',
    serve_cmd='mise run devx:serve',
    serve_env=MISE_ENV,
    readiness_probe=probe(http_get=http_get_action(port=3120, path='/health')),
    resource_deps=['devx-vars'],
    links=['http://localhost:3120', 'http://localhost:3120/health'],
    labels=['03-app'],
)
