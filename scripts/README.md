# Scripts Directory

This directory contains utility scripts for database management, testing, and debugging.

## Database Management Scripts

- `backup-restore-drill.mjs` - Makes and verifies a manual encrypted backup. See the [runbook](../docs/RESILIENCE_RUNBOOK.md#manual-backup)

## Testing Scripts

- `test-family-setup-flow.mjs` - Integration test for family create/join API
- `run-local-e2e.mjs` - Runs the production build and Playwright release tests against disposable local Supabase

### Release browser tests

Use `npm run test:e2e:local` after installing Chromium. Local runs use one worker
and the stable Supabase CLI. The launcher resets the verified local database by
default. Set `LOCAL_E2E_WORKDIR` to a separate disposable project as described
in the [deployment guide](../docs/DEPLOYMENT.md).

The release workflow runs on a fresh GitHub-hosted Ubuntu 26.04 Arm runner.
It starts `npm ci` and the
[experimental Supabase Docker stack](https://github.com/supabase/cli/blob/v3.8.0/apps/cli/docs/stack-commands.md)
together. Once npm finishes, the project's Playwright CLI installs Chromium's
headless shell and system packages in parallel. As soon as npm and Supabase
are ready, the launcher can check migrations, verify Auth and build the app
while the browser finishes installing. All of these steps must succeed
before Playwright runs any tests.

To diagnose slow browser setup, compare the Chromium installation finish
time with the end of the production build. Only time after the build delays
the tests. Check Ubuntu's `Fetched` lines for package mirror delays as well
as the browser download.

Only Postgres, Auth, REST and Realtime are needed. When adding a test that uses
another service, update the exclusions in `run-local-e2e.mjs`. The six browser
workers share this stack, so each test needs isolated accounts and family data.
Keep the connectivity scenario early in discovery order so its automatic retry
can run alongside the other flows.

### Auth email safety (`test-family-setup-flow.mjs`)

Against **hosted** Supabase, this script requires `SUPABASE_SERVICE_ROLE_KEY` so it can create users with `email_confirm: true` without sending confirmation emails. Without it, the script exits immediately to avoid bounces from `signUp()` on fake addresses.

For auth testing without the service role, use **local Supabase** (`npx supabase start`); auth emails are captured in Mailpit, not sent to the internet.

## Usage

Most scripts can be run directly:

```bash
node scripts/script-name.mjs
```

Some scripts may require environment variables to be set. Check individual scripts for specific requirements.
