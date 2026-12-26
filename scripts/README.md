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

The release workflow runs on a fresh GitHub-hosted Ubuntu 24.04 Arm runner.
It starts `npm ci` and the
[experimental Supabase Docker stack](https://github.com/supabase/cli/blob/v3.8.0/apps/cli/docs/stack-commands.md)
together. The release step uses npm's [prefer-offline](https://docs.npmjs.com/cli/v11/using-npm/config/#prefer-offline)
setting. Missing packages still download on a cold runner. Once npm finishes,
the project's Playwright CLI installs Chromium's headless shell and system
packages. All setup must pass before migrations run.

To investigate a slow run, compare the Supabase startup time in the job log
with the sum of the npm and Chromium times. The longer path determines when
migrations can start. If Chromium setup is slow, check the `Fetched` lines
for Ubuntu package mirror delays as well as the browser download. Once the
tests start, the Playwright list reporter shows how long each case took.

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
