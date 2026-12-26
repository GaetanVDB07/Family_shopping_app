import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import dotenv from 'dotenv';

const IMAGE = 'postgres:17-alpine';
const MAGIC = Buffer.from('SHOPBACKUP1');

function run(command, args, { capture = false, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) {
    const diagnostic = `${result.stderr || result.stdout || ''}`
      .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[database-url-redacted]')
      .trim();
    throw new Error(
      `${command} failed with exit code ${result.status}${diagnostic ? `: ${diagnostic}` : ''}`,
    );
  }
  return result;
}

export async function encryptBackup(inputPath, outputPath, passphrase) {
  const plaintext = await readFile(inputPath);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  await writeFile(outputPath, Buffer.concat([MAGIC, salt, iv, tag, ciphertext]), { mode: 0o600 });
}

export async function decryptBackup(inputPath, outputPath, passphrase) {
  const encrypted = await readFile(inputPath);
  if (!encrypted.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Backup file has an invalid format marker.');
  }
  let offset = MAGIC.length;
  const salt = encrypted.subarray(offset, offset += 16);
  const iv = encrypted.subarray(offset, offset += 12);
  const tag = encrypted.subarray(offset, offset += 16);
  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(encrypted.subarray(offset)), decipher.final()]);
  await writeFile(outputPath, plaintext, { mode: 0o600 });
}

function sha256(fileBuffer) {
  return createHash('sha256').update(fileBuffer).digest('hex');
}

function dockerMountPath(value) {
  return path.resolve(value).replaceAll('\\', '/');
}

async function restoreAndVerify(dumpPath) {
  const containerName = `shopping-restore-drill-${Date.now()}`;
  let containerStarted = false;
  try {
    run('docker', [
      'run', '--detach', '--rm', '--name', containerName,
      '--env', 'POSTGRES_PASSWORD=restore-drill-only',
      '--env', 'POSTGRES_DB=restore_drill',
      IMAGE,
    ], { capture: true });
    containerStarted = true;

    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      // The image starts a socket-only bootstrap server before creating POSTGRES_DB.
      // Require a real query over TCP so we wait for initialization to finish.
      const result = run('docker', [
        'exec', '--env', 'PGPASSWORD=restore-drill-only', containerName,
        'psql', '--host=127.0.0.1', '--username=postgres', '--dbname=restore_drill',
        '--no-psqlrc', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1',
        '--command=SELECT 1',
      ], {
        capture: true,
        allowFailure: true,
      });
      if (result.status === 0 && result.stdout.trim() === '1') {
        ready = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    if (!ready) throw new Error('Temporary restore database did not become ready.');

    run('docker', [
      'exec', containerName,
      'psql', '--username=postgres', '--dbname=restore_drill', '--set=ON_ERROR_STOP=1',
      '--command', `create role authenticated nologin;
        create schema shopping_private;
        create schema auth;
        create function auth.uid() returns uuid language sql stable as 'select null::uuid';`,
    ], { capture: true });

    run('docker', ['cp', dumpPath, `${containerName}:/tmp/application.dump`]);
    run('docker', [
      'exec', containerName,
      'pg_restore', '--username=postgres', '--dbname=restore_drill',
      '--no-owner', '--no-privileges', '/tmp/application.dump',
    ], { capture: true });

    const result = run('docker', [
      'exec', containerName,
      'psql', '--username=postgres', '--dbname=restore_drill', '--tuples-only', '--no-align',
      '--command', `select json_build_object(
        'families', (select count(*) from public.families),
        'family_members', (select count(*) from public.family_members),
        'grocery_items', (select count(*) from public.grocery_items),
        'requires_receipts', exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'families' and column_name = 'code_expires_at'),
        'operational_tables', (select count(*) from information_schema.tables
          where table_schema = 'shopping_private' and table_name in ('create_receipts', 'account_deletions')),
        'requires_shopping', exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'grocery_items' and column_name = 'list_id'),
        'shopping_tables', (select count(*) from information_schema.tables where table_schema = 'shopping_private'
          and table_name in ('shopping_lists', 'shopping_preferences', 'recurring_items', 'purchases')),
        'requires_spar', exists (select 1 from information_schema.columns where table_schema = 'shopping_private'
          and table_name = 'shopping_preferences' and column_name = 'spar_store'),
        'store_prices', coalesce(to_regclass('shopping_private.store_prices'), to_regclass('shopping_private.spar_prices')) is not null,
        'has_ledger', to_regclass('shopping_private.schema_migrations') is not null,
        'has_receipt_links', exists (select 1 from information_schema.columns where table_schema = 'shopping_private'
          and table_name = 'purchases' and column_name = 'receipt_id'),
        'foreign_keys', (select count(*) from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace)
      );`,
    ], { capture: true });

    const report = JSON.parse(result.stdout.trim());
    if (report.foreign_keys < 2) throw new Error('Restore drill did not preserve expected foreign keys.');
    if (report.requires_receipts && report.operational_tables !== 2) {
      throw new Error('Restore drill did not preserve offline receipts and account deletion jobs.');
    }
    if (report.requires_shopping && report.shopping_tables !== 4) {
      throw new Error('Restore drill did not preserve all four shopping tables.');
    }
    if (report.requires_spar && !report.store_prices) throw new Error('Restore drill lost store price history.');
    // Older backups may predate either migration. For newer dumps actually read
    // each table, so a missing table fails even when the source had zero rows.
    const scalar = (query) => run('docker', [
      'exec', containerName, 'psql', '--username=postgres', '--dbname=restore_drill',
      '--no-psqlrc', '--tuples-only', '--no-align', '--set=ON_ERROR_STOP=1', '--command', query,
    ], { capture: true }).stdout.trim();
    const migrations = report.has_ledger
      ? scalar('SELECT name FROM shopping_private.schema_migrations').split(/\r?\n/) : [];
    if (migrations.includes('20261216150000_usage_totals.sql')) {
      report.usage_totals = Number(scalar('SELECT count(*) FROM shopping_private.usage_totals'));
    }
    if (migrations.includes('20261215110000_receipt_reliability.sql') || report.has_receipt_links) {
      report.scan_budget_months = Number(scalar('SELECT count(*) FROM shopping_private.receipt_ai_budget'));
    }
    if (report.has_receipt_links || migrations.includes('20261215143556_receipt_spending.sql')) {
      report.receipts = Number(scalar('SELECT count(*) FROM shopping_private.receipts'));
      report.receipt_aliases = Number(scalar('SELECT count(*) FROM shopping_private.receipt_aliases'));
      if (scalar(`SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND convalidated
          AND conrelid = 'shopping_private.purchases'::regclass
          AND confrelid = 'shopping_private.receipts'::regclass`) !== '1') {
        throw new Error('Restore drill lost the link between purchases and receipts.');
      }
    }
    if (migrations.includes('20261219163000_receipt_corrections.sql')) {
      report.receipt_lines = Number(scalar('SELECT count(*) FROM shopping_private.receipt_lines'));
      report.receipt_revisions = Number(scalar('SELECT count(*) FROM shopping_private.receipt_revisions'));
    }
    return report;
  } finally {
    if (containerStarted) {
      run('docker', ['stop', containerName], { capture: true, allowFailure: true });
    }
  }
}

async function createDump(sourceDatabaseUrl, tempDirectory) {
  const dumpPath = path.join(tempDirectory, 'application.dump');
  const envPath = path.join(tempDirectory, 'source.env');
  const source = new URL(sourceDatabaseUrl);
  const databaseName = decodeURIComponent(source.pathname.replace(/^\//, ''));
  const isLocal = /^(127\.0\.0\.1|localhost)$/.test(source.hostname);
  const sslMode = source.searchParams.get('sslmode')
    || (isLocal ? 'disable' : 'require');
  const libpqEnvironment = [
    `PGHOST=${isLocal ? 'host.docker.internal' : source.hostname}`,
    `PGPORT=${source.port || '5432'}`,
    `PGUSER=${decodeURIComponent(source.username)}`,
    `PGPASSWORD=${decodeURIComponent(source.password)}`,
    `PGDATABASE=${databaseName}`,
    `PGSSLMODE=${sslMode}`,
  ].join('\n');
  await writeFile(envPath, `${libpqEnvironment}\n`, { mode: 0o600 });
  run('docker', [
    'run', '--rm', '--env-file', envPath,
    ...(isLocal ? ['--add-host=host.docker.internal:host-gateway'] : []),
    '--volume', `${dockerMountPath(tempDirectory)}:/backup`,
    IMAGE,
    'pg_dump', '--format=custom', '--no-owner', '--no-privileges',
    '--table=public.families', '--table=public.family_members', '--table=public.grocery_items',
    '--table=shopping_private.create_receipts', '--table=shopping_private.account_deletions',
    '--table=shopping_private.join_attempts',
    '--table=shopping_private.schema_migrations',
    '--table=shopping_private.shopping_lists', '--table=shopping_private.shopping_preferences',
    '--table=shopping_private.spar_prices', '--table=shopping_private.store_prices',
    '--table=shopping_private.recurring_items', '--table=shopping_private.purchases',
    '--table=shopping_private.receipts', '--table=shopping_private.receipt_aliases',
    '--table=shopping_private.receipt_lines', '--table=shopping_private.receipt_revisions',
    '--table=shopping_private.receipt_ai_budget',
    '--table=shopping_private.usage_totals',
    '--file=/backup/application.dump',
  ], { capture: true });
  return dumpPath;
}

async function main() {
  // Never fall back to dumping production when the path is missing.
  const { values: { 'encrypted-input': encryptedInput } } = parseArgs({
    options: { 'encrypted-input': { type: 'string' } },
  });
  if (encryptedInput === '') throw new Error('--encrypted-input requires a file path.');
  dotenv.config({ path: '.env.production', quiet: true });
  const outputPath = process.env.BACKUP_OUTPUT ? path.resolve(process.env.BACKUP_OUTPUT) : null;
  const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
  const tempDirectory = await mkdtemp(path.join(tmpdir(), 'shopping-restore-drill-'));

  try {
    let dumpPath;
    if (encryptedInput) {
      if (!passphrase) throw new Error('BACKUP_ENCRYPTION_KEY is required to verify an encrypted backup.');
      dumpPath = path.join(tempDirectory, 'decrypted.dump');
      await decryptBackup(path.resolve(encryptedInput), dumpPath, passphrase);
    } else {
      const sourceDatabaseUrl = process.env.SOURCE_DATABASE_URL || process.env.DATABASE_URL;
      if (!sourceDatabaseUrl) throw new Error('SOURCE_DATABASE_URL is required.');
      const hostname = new URL(sourceDatabaseUrl).hostname;
      if (!hostname.endsWith('.supabase.com') && !/^(127\.0\.0\.1|localhost)$/.test(hostname)) {
        throw new Error('Refusing to dump an unexpected database host.');
      }
      dumpPath = await createDump(sourceDatabaseUrl, tempDirectory);

      if (outputPath) {
        if (!passphrase || passphrase.length < 24) {
          throw new Error('BACKUP_ENCRYPTION_KEY must be at least 24 characters for retained backups.');
        }
        await mkdir(path.dirname(outputPath), { recursive: true });
        await encryptBackup(dumpPath, outputPath, passphrase);
        const verificationPath = path.join(tempDirectory, 'encryption-check.dump');
        await decryptBackup(outputPath, verificationPath, passphrase);
        if (sha256(await readFile(dumpPath)) !== sha256(await readFile(verificationPath))) {
          throw new Error('Encrypted backup verification failed.');
        }
      }
    }

    const restoreReport = await restoreAndVerify(dumpPath);
    console.log(JSON.stringify({ ok: true, restoreReport, encryptedArtifact: Boolean(outputPath) }, null, 2));
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
