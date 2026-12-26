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

On a fresh GitHub-hosted Ubuntu 26.04 Arm runner the release workflow starts
three tasks at the same time.

- Install the project with `npm ci`, then use its Playwright CLI to download
  Chromium's headless shell and FFmpeg.
- Install Chromium's system libraries and fonts. A temporary npm project uses
  the exact `playwright-core` entry and integrity hash from the lockfile. That
  copy can run `install-deps` while the main install replaces `node_modules`.
- Start the [Supabase Docker stack](https://github.com/supabase/cli/blob/v3.8.0/apps/cli/docs/stack-commands.md).

The migration checks and production build can proceed while the system
packages finish. All three tasks and the build must pass before the tests
start. To measure browser readiness, compare the system package time with
the sum of the project install and headless shell times. The longer one
determines when Chromium is ready. Check Ubuntu's `Fetched` lines if the
system packages are slow.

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
