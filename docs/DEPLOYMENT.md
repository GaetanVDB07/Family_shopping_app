# Deployment Guide

## Upgrade for the receipt barcode index

Back up the database and schedule both `npm run db:migrate -- --dry-run` and
`npm run db:migrate` for a quiet period. Each pass builds the barcode index in
`20261226141000_receipt_lines_by_barcode.sql` inside the migration transaction.
Reads continue, but writes to receipt lines wait until the transaction ends.
If the runner times out, the transaction rolls back and the API keeps working
with the previous indexes.

## Upgrade to 1.29.9

Back up the database, preview the versioned migrations with `--dry-run` and apply
`20261225230000_grocery_create_ref.sql` before updating the API. It adds a nullable
reference so the client can reconcile a pending add with a saved grocery item.
Older rows and clients continue to work. The private create receipts still
control whether a retry can insert a row.

## Upgrade to 1.27.0

Back up the database, run the migration runner with `--dry-run`, then apply
`20261220180000_variable_weight_receipts.sql` before deploying the 1.27 API.
This adds a flag to private receipt lines. Existing rows default to false.
Older clients can still submit receipts. The flag is preserved on correction.
Check a receipt containing weighed products in Budget. Those amounts should
remain visible there and stay out of store prices and barcode estimates.

## Upgrade to 1.26.0

Back up the database, run the versioned migration runner with `--dry-run` and apply
`20261219163000_receipt_corrections.sql` before deploying the 1.26 API. This adds
the import time and revision number to receipts and creates two private tables.
The updated backup drill includes both tables. Original photos are never stored.

Existing receipts keep their totals and their original price observations. They
have no verifiable line mapping, so only the total can be edited. New paid
receipts keep versioned lines. Price history combines their current revision
with older observations and price-only imports. A rollback to 1.25 keeps the
data but hides those new line prices until the 1.26 API is restored. Keep the
new tables and columns in place.

## Upgrade to 1.24.0

Run the versioned migration runner before switching the API to this release.
The new private table stores one count per action and Brussels calendar day.
Counting starts automatically for signed-in shoppers while online. Let the
group know about these shared counts before rollout. There is no in-app
switch, dashboard or report endpoint. No usage history or analytics identifiers
are saved on the device.
The normal authenticated API handles short batches of action names without a
referrer. The server validates the names, adds counts atomically and never
writes user, device, family, product or receipt fields to the metrics table.
The regular authenticated keepalive prunes totals outside the 60-day window.
The manual encrypted backup also covers this table.

The family access migration keeps the existing read permissions and computes
the signed-in identity once per statement. On older databases it also sets an
empty search path on the two legacy membership helpers. Their references to
`public.family_members` must stay schema-qualified. Fresh installs omit them.
Check the Supabase advisors after applying the migration. Database engine
patches require a separate maintenance window.

### Private usage report

On a trusted machine, set `DATABASE_URL` explicitly using a secure environment.
The report only needs `USAGE` on the private schema and `SELECT` on
`shopping_private.usage_totals`. Keep database credentials out of the client.
Run `npm run usage:report` for the last 7 days or `npm run usage:report -- 30`
for 30 days. The report compares those days, including today, with the
preceding period. The current day is partial. During the first weeks,
earlier periods may include days before collection began.

Treat the figures as indicators. Each shopper can contribute many actions.
Offline activity, aborted requests and failed uploads may be missing.
From 1.27, `receipt_focus` counts scans that initially show just the lines
needing review. `receipt_resumed` counts reopening a local draft and
`receipt_link_accepted` counts taps on a suggested product link. None of
these indicates a completed purchase. The report contains daily counts only.
The app counts each finished scan attempt, including retries. A readable scan
can still require review. Accepting an installation prompt does not confirm
that the operating system installed the app. No billing or access decisions
depend on client-reported counts.

## Upgrade to 1.15.0

Apply the versioned purchase-product and family favorite store migrations
before deploying the API. The first adds nullable columns to private
purchase and recurring-item records.
Existing purchases that still reference their grocery item inherit its barcode,
quantity and unit. Detached purchases keep their original totals. The app
does not guess missing barcodes from similar names.

The authenticated `GET /api/product?barcode=…` route uses three public
services. No provider account, API key, paid trial or scheduled import is
required. Tapping the search button sends the barcode to
[Open Food Facts](https://openfoodfacts.github.io/openfoodfacts-server/api/),
[PrijsProfeet Belgium](https://www.prijsprofeet.be/api) and
[Open Prices](https://prices.openfoodfacts.org/api/docs). The browser loads
product images from images.openfoodfacts.org. Keep the source links visible.
Camera frames stay on the device. Provider requests exclude family data,
shopper credentials and list contents.

Family admins can select preferred chains under **Instellingen → Favoriete
winkels**. Members can view the selection. The second migration adds
`favorite_stores` to `shopping_private.shopping_preferences`. Each family
starts with an empty selection. The app ignores any personal favorites
from earlier preview builds to avoid sharing a user's private preferences.
The scanner ranks available results within each section for the active
family. No postcode or device location is required. Public observations show
the chain and date. Prices can vary by branch.

Use a named grocery list for each shop. Scan a product, search, enter
the total for the whole line and check it off. Repeat the scan to verify
the saved total for that list. Check the same barcode on a second list
and verify the first price stays separate. Promotions and historical public
observations are for reference only. Confirm that manual entry still works
offline and during a provider outage.

The per-process cache holds up to 300 public responses for 15 minutes
(30 seconds on partial failure) with a new key each Brussels calendar day.
The 80 uncached searches per minute limit applies to one server instance.
Multiple instances may share an upstream quota. When limits are reached,
users can continue entering products manually.

## Upgrade to 1.14.0

Use Supabase with PostgreSQL 15 or later. The recurring-item uniqueness
constraint uses `NULLS NOT DISTINCT`. Follow the migration procedure below
before enabling the new API. The migrations retain existing groceries on
the default list, add private shopping tables and configure private Realtime
channels. Check the project's other `realtime.messages` policies before
deployment. Additional permissive policies may grant access independently.

Deploy the API and client together. **Do not serve an older API once named
lists are in use.** Earlier APIs read every list as one family list and
apply bulk operations to all lists. If a rollback is necessary, pause writes
and keep the list-aware API until a compatible build is available. Never drop
the shopping columns to undo a client release.

Check the default list, a new store list, two authenticated shoppers and
a nonmember. Check off a priced item, undo it, then repeat and clear the
list to confirm that the completed purchase stays in the spending history.
Use HTTPS on real phones for the optional camera and screen wake features.
Camera input stays on the device. Recognition uses family history. Unknown
codes require a product name. Manual entry remains available without camera
access. Weekly suggestions appear in the app after seven days.

The local release suite exercises mobile Chromium. On physical Android
and iOS hardware, also check permission denial and resumption, barcode focus,
sleep and unlock, keyboard handling, installation and a cold offline launch.
After a separately approved release, run the production health workflow and
review `client_error`, API latency and failed account-deletion retries.

## Upgrade to 1.13.0

Set `DATABASE_URL` explicitly to the intended Supabase database in a trusted
terminal or secret store. Use a direct connection or session pooler. Take a
verified backup first. Run `npm run db:migrate -- --dry-run` and review the
pending filenames. Then run `npm run db:migrate` before deploying the matching
API and client. A repeat run should show an empty array. This also initializes
fresh Supabase projects. Do not mix schema pushes with versioned migrations.

The runner locks concurrent deploys, verifies SHA-256 checksums, and commits
all pending changes together. Never edit an applied SQL file. Add the next
timestamped SQL file to `migrations/` without transaction wrappers. Roll back
the app first if needed. Keep the additive schema and migration ledger intact.
After a data-only restore, reapply database grants, policies and Realtime
publication settings before enabling client traffic.

Run `npm run test:e2e:local` on a disposable project for migration, concurrency,
offline, accessibility and screenshot checks. The concurrency test uses six
shoppers by default. Set `E2E_SHOPPERS` from 2 to 20 and optionally set
`E2E_MAX_WRITE_P95_MS` to enforce a latency target for that environment.

In the [hosted release check](../scripts/README.md#release-browser-tests),
look for `flaky` in the Playwright summary even when the job is green. A test
retry starts a new browser session. The weak-signal test separately checks
that the app retries on its own in the original session. It verifies the
saved rows while responses are still being dropped and after the connection
recovers. To reproduce it on a disposable project, run
`npm run test:e2e:local -- tests/e2e/connectivity.spec.ts`.

Filter server logs for `client_error` to monitor errors by version, screen,
and error class. Only authenticated, online clients report and reports are
throttled per browser and server instance. Messages, URLs and stacks are omitted.

## Upgrade to 1.12.0

Use the same Supabase project for PostgreSQL, Auth and Realtime in each environment.
For a new project, use the versioned migrations above instead. For an existing 1.11 installation,
the first SQL script below adds the required public column with a default.
Run these scripts in order **before deploying the new API**, using the project's
SQL editor or a privileged database connection.

1. [Apply the backend migration](../scripts/audit-backend.sql) to add invitation expiry,
   shared join counters, offline create receipts and pending account deletions.
   Keep the `shopping_private` schema outside the schemas exposed by PostgREST.
2. [Apply grants and row policies](../scripts/enable-rls.sql) to allow authenticated
   family reads and restrict invitation codes and mutations to the server.
3. [Enable Realtime](../scripts/enable-realtime.sql). All three scripts can be run again.

Set `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` on the server only. An authenticated
keepalive retries incomplete Auth deletion in batches of ten. Completed deletion
records expire after seven days. Shared history retains user IDs and replaces the
display name with “Verwijderde gebruiker”. Keep database backups of the private
schema alongside the public tables so pending jobs and receipts survive recovery.

Existing invitations expire 30 days after migration. Admins can replace a code
from family management. Removing a member or transferring administration
invalidates the old invite. Only admins can see a current code in the app.

Ask existing users to sync any outstanding offline edits with the old app before
upgrading. Unattempted legacy additions with a matching author migrate on first
use. Previously attempted additions and changes without a verifiable owner
stay isolated on the device. Review the list manually if a warning appears.
New changes are scoped to the signed-in user and family. Sign-out clears local
snapshots while retaining that user's pending work. Previously verified families
can reopen offline for up to 24 hours after the last membership check. Reconnect
revalidates membership before replay.

Run `npm run test:e2e:local` on a disposable local Supabase project. It resets
that project's database by default, applies the versioned schema and policies,
and builds the app with local credentials. Set `LOCAL_E2E_WORKDIR` to the parent
of a separately initialized `supabase` directory to isolate an existing local project.
Rebuild with the target project's public Vite variables before releasing.

## Development vs Production Setup

### Development Environment
- **Database**: Development Supabase Postgres
- **Supabase**: Development project
- **Domain**: localhost:5000
- **Environment**: `.env.development`

### Production Environment  
- **Database**: Production database (Supabase Postgres)
- **Supabase**: Production project
- **Domain**: https://family-shopping-app-eta.vercel.app
- **Environment**: `.env.production` locally; Vercel env vars in production

> **Note:** `family-shopping-app.vercel.app` is not linked to this project (API returns 404). Use **`family-shopping-app-eta.vercel.app`** as the production URL. Set GitHub secret `PROD_BASE_URL` to that URL for the keepalive workflow.

## Setup Steps

### 1. Create Development Database
1. Create a local or hosted Supabase development project
2. Copy the connection string to `.env.development`

### 2. Create Production Database
1. Create a separate Supabase project for production
2. Copy the connection string to `.env.production`

### 3. Create Supabase Projects
1. Go to [Supabase](https://supabase.com)
2. Create a development project
3. Create a production project
4. Copy the URLs and keys to respective `.env` files

### 4. Local Development
```bash
# Reads .env.development
npm run dev
```

### 5. Deploy to Production

#### Option A: Vercel (Recommended)
1. Install Vercel CLI: `npm i -g vercel`
2. Login: `vercel login`
3. Deploy: `vercel --prod`
4. Set environment variables in Vercel dashboard

#### Option B: Railway
1. Connect your GitHub repo to Railway
2. Set environment variables in Railway dashboard
3. Deploy automatically on git push

#### Option C: Render
1. Connect your GitHub repo to Render
2. Set environment variables in Render dashboard
3. Deploy automatically on git push

## Development Workflow

### Daily Development
```bash
# Start development server
npm run dev

# Make changes and test locally
# Commit and push to git
git add .
git commit -m "Your changes"
git push origin main
```

### Deploy Updates to Production
```bash
# Build for production, with the VITE_* values set in your environment
npm run build

# Deploy (if using Vercel)
vercel --prod

# Or just push to main branch if using auto-deployment
git push origin main
```

## Database Migrations

### Development
```bash
node --env-file=.env.development scripts/migrate.mjs
```

### Production
```bash
node --env-file=.env.production scripts/migrate.mjs --dry-run
```

## Environment Variables Needed

Copy these to your actual `.env.development` and `.env.production` files:

### Development
- `DATABASE_URL`: Your development database connection string
- `SUPABASE_URL`: Your development Supabase project URL
- `SUPABASE_ANON_KEY`: Your development Supabase anon key
- `VITE_SUPABASE_URL`: Same as SUPABASE_URL
- `VITE_SUPABASE_ANON_KEY`: Same as SUPABASE_ANON_KEY

### Production
- Same variables but pointing to production services
- `CRON_SECRET`: Random secret for `/api/cron/keepalive` (required in production)

## Keepalive cron

Supabase free-tier projects **pause after ~7 days of inactivity**. A paused project means auth, Realtime, and the database are unavailable until someone wakes it up manually.

The app runs a daily keepalive that:

1. Runs `SELECT 1` against Postgres (keeps the DB connection warm)
2. Retries pending Auth deletions and cleans up old join counters when the server credentials are configured

Two schedulers hit the same endpoint so one failure does not leave the stack idle:

| Scheduler | Config | Schedule |
|-----------|--------|----------|
| Vercel cron | `vercel.json` | Daily 03:00 UTC |
| GitHub Actions | `.github/workflows/keepalive.yml` | Daily 02:08 UTC |

The endpoint is protected with `CRON_SECRET` in production. Unauthenticated requests get **401**; if the secret is missing in production, the handler returns **503** (fail closed).

### Setup

1. Generate a secret: `openssl rand -hex 32`
2. **Vercel** — add `CRON_SECRET` to Production environment variables. Vercel cron automatically sends `Authorization: Bearer <CRON_SECRET>` when invoking the route.
3. **GitHub** — add repo secrets:
   - `CRON_SECRET` — same value as Vercel
   - `PROD_BASE_URL` — e.g. `https://family-shopping-app-eta.vercel.app` (no trailing slash)

Verify manually:

```bash
curl -i https://family-shopping-app-eta.vercel.app/api/cron/keepalive
# Expect 401 Unauthorized

curl -i -H "Authorization: Bearer YOUR_CRON_SECRET" \
  https://family-shopping-app-eta.vercel.app/api/cron/keepalive
# Expect 200 { "ok": true, "message": "keepalive ok" }
```

You can also run the GitHub workflow manually (**Actions → Keep Supabase alive → Run workflow**).
