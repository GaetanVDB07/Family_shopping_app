# Production resilience runbook

## Automated checks

- `production-health.yml` runs every 30 minutes. It samples `/api/ping`, verifies
  the unauthenticated 401 guard, calls the protected database keepalive, and
  fails after three consecutive checks where p95 latency exceeds 1500 ms or a
  service returns an unexpected status. It reuses one GitHub issue across
  outages and closes it after recovery.
- When `VERCEL_TOKEN` is configured, the same workflow also checks recent
  structured runtime logs for elevated 401/500 rates and slow p95 responses.

There is no scheduled backup. Make one by hand before a schema change or other
risky work, as described below.

Required GitHub secrets:

- `PROD_BASE_URL` and `CRON_SECRET` for synthetic monitoring.
- Optional `VERCEL_TOKEN` for rate-based 401/500 and runtime-latency checks.

## Manual backup

The script needs Docker. It reads the live database from `.env.production`,
writes an AES-256-GCM encrypted file and restores the dump into a temporary
Postgres container to verify it. It covers the application tables only, not the
login accounts in Supabase Auth. Keep the file outside this repository.

```powershell
$env:BACKUP_ENCRYPTION_KEY = Read-Host "Passphrase (24 characters or more)"
$file = "$HOME\Documents\shopy-backups\shopy-$(Get-Date -Format yyyy-MM-dd).dump.enc"
$env:BACKUP_OUTPUT = $file
npm run resilience:restore-drill
```

Then check that the encrypted file itself restores, and clear the passphrase:

```powershell
node scripts/backup-restore-drill.mjs --encrypted-input $file
Remove-Item Env:BACKUP_ENCRYPTION_KEY, Env:BACKUP_OUTPUT
```

Both commands must report `"ok": true` with plausible family, member and grocery
counts. The drill also verifies the purchase-to-receipt foreign key. Older dumps
can omit receipt data even when the migration ledger lists it.
Treat a failed drill as an incomplete backup and retain the last verified copy.
Without the passphrase a backup cannot be opened.

## Production restore

For version 1.12 or later, ensure the `shopping_private` schema exists before
restoring a table-only dump. Review queued account deletions against the restored
Auth state before resuming the keepalive job. Reapply the [database setup scripts](DEPLOYMENT.md#upgrade-to-1120)
to restore grants, join counters and publications. Apply the versioned migrations
for any newer release after checking the restored migration ledger.

For 1.14 and later, a table-only restore excludes the managed
`realtime.messages` table. Its policies must be recreated even if
`shopping_private.schema_migrations` already contains both presence entries.
On a fresh target without these two policies, apply
[the presence policies](../migrations/20261212214625_presence.sql) followed by
[the private channel read policy](../migrations/20261212215441_channel_access.sql).
On a target with existing policies, compare the definitions first. Check
that a member can join and a nonmember is denied before resuming traffic.

Never restore a backup straight into production. A production restoration
requires explicit approval, a maintenance window, a fresh backup, and a written
recovery point. Prefer Supabase Dashboard physical/PITR restore when available,
because it includes Auth and managed schemas. The encrypted logical backup is a
second recovery path for application data only; it does not replace Supabase
Auth or Storage backups.

Before restoring production:

1. Stop application writes and notify users of downtime.
2. Confirm the selected recovery point and expected data-loss window.
3. Export a fresh encrypted logical backup.
4. Use Supabase Dashboard **Database → Backups** for physical/PITR restoration,
   or restore the logical dump to a new project first.
5. Reapply RLS and Realtime configuration, verify table counts, sign-in, family
   selection, list mutation, and settings/logout flows.
6. Resume writes only after both database and application smoke tests pass.
