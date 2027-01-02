# Workflare local development environment — orchestrated exclusively by Tilt
# (`mise run dev` runs `tilt up`; `tilt down` stops it).
# Starts local Stalwart (IMAP/SMTP/CalDAV/CardDAV), seeds test mailboxes + sample threads,
# materializes `.dev.vars` from `mise env`, and runs Vite + Worker on WORKFLARE_PORT.

docker_compose('./docker-compose.yml')  # pyright: ignore[reportUndefinedVariable]

dc_resource('stalwart', labels=['01-infra'], links=['http://localhost:3880'])  # pyright: ignore[reportUndefinedVariable]

watch_file('mise.toml')  # pyright: ignore[reportUndefinedVariable]
if os.path.exists('mise.local.toml'):  # pyright: ignore[reportUndefinedVariable]
    watch_file('mise.local.toml')  # pyright: ignore[reportUndefinedVariable]

MISE_ENV = decode_json(str(local('mise env --json', quiet=True)))  # pyright: ignore[reportUndefinedVariable]
APP_PORT = int(MISE_ENV.get('WORKFLARE_PORT', '3120'))

local_resource(  # pyright: ignore[reportUndefinedVariable]
    'seed-mail',
    cmd='./node_modules/.bin/tsx .config/scripts/seed-local.ts',
    env=MISE_ENV,
    deps=['.config/scripts/seed-local.ts'],
    resource_deps=['stalwart'],
    labels=['02-setup'],
)

local_resource(  # pyright: ignore[reportUndefinedVariable]
    'dev-vars',
    cmd='./node_modules/.bin/tsx .config/scripts/write-dev-vars.ts',
    env=MISE_ENV,
    labels=['02-setup'],
)

load('ext://uibutton', 'cmd_button', 'location')  # pyright: ignore[reportUndefinedVariable]

cmd_button(
    'reseed',
    argv=['./node_modules/.bin/tsx', '.config/scripts/seed-local.ts'],
    resource='seed-mail',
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

local_resource(  # pyright: ignore[reportUndefinedVariable]
    'workflare',
    serve_cmd='./node_modules/.bin/vite dev --port %d' % APP_PORT,
    serve_env=MISE_ENV,
    readiness_probe=probe(http_get=http_get_action(port=APP_PORT, path='/health')),  # pyright: ignore[reportUndefinedVariable]
    resource_deps=['dev-vars'],
    links=['http://localhost:%d' % APP_PORT, 'http://localhost:%d/health' % APP_PORT],
    labels=['03-app'],
)
