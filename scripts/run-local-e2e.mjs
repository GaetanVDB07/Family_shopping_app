import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { existsSync } from 'node:fs';
import { migrate } from './migrate.mjs';
import path from 'node:path';

const SUPABASE_CLI_VERSION = '2.109.1';
// GitHub-hosted runners start with an empty Docker daemon. Local runs still reset their
// verified test database unless the caller explicitly opts into reuse.
const freshRunner = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
// These are the container names accepted by the pinned CLI (not its help aliases).
const startArgs = freshRunner
  ? ['start', '--exclude', 'edge-runtime,imgproxy,logflare,mailpit,postgres-meta,storage-api,studio,vector']
  : ['start'];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    shell: false,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(
      `${command} ${args.join(' ')} failed with exit code ${result.status}${output ? `\n${output.slice(-4_000)}` : ''}`,
    );
  }
  return result.stdout ?? '';
}

function npx(args, options = {}) {
  const candidates = [
    process.env.npm_execpath
      ? path.join(path.dirname(process.env.npm_execpath), 'npx-cli.js')
      : null,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    path.join(path.dirname(path.dirname(process.execPath)), 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
  ].filter(Boolean);
  const cli = candidates.find((candidate) => existsSync(candidate));
  if (!cli) throw new Error('Could not locate the npm npx launcher. Run this script through npm.');
  return run(process.execPath, [cli, ...args], options);
}

function supabase(args, { preferGitHubMirror = false, ...options } = {}) {
  const workdir = process.env.LOCAL_E2E_WORKDIR;
  // In CLI 2.109.1, --exclude skips the Storage server but database setup still
  // pulls its image and runs its migrations unless storage.enabled is false.
  const env = freshRunner ? { ...process.env, SUPABASE_STORAGE_ENABLED: 'false' } : process.env;
  // The CLI's registry override disables its usual fallbacks. Only try the
  // GitHub mirror on the first hosted start so the retry keeps those fallbacks.
  if (freshRunner && preferGitHubMirror && !env.SUPABASE_INTERNAL_IMAGE_REGISTRY) {
    env.SUPABASE_INTERNAL_IMAGE_REGISTRY = 'ghcr.io';
  }
  return npx(
    ['--yes', `supabase@${SUPABASE_CLI_VERSION}`, ...args, ...(workdir ? ['--workdir', workdir] : [])],
    { ...options, env },
  );
}

function parseEnv(output) {
  return Object.fromEntries(
    output
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z0-9_]+)="(.*)"$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2]]),
  );
}

async function waitForLocalAuth(apiUrl) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${apiUrl}/auth/v1/health`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
    } catch {
      // A reset restarts the auth container; retry until its health endpoint is ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error('Local Supabase Auth did not become healthy after reset.');
}

async function startSupabase() {
  try {
    supabase(startArgs, { capture: true, preferGitHubMirror: true });
  } catch (error) {
    // Only retry on the disposable CI machine: clearing a failed start deletes its data.
    if (!freshRunner) throw error;
    console.log(`::warning::Local Supabase did not start; trying once more. See the log for the reason.\n${error.message}`);
    try {
      supabase(['stop', '--no-backup'], { capture: true });
    } catch (stopError) {
      console.log(`Clearing the failed start also failed: ${stopError.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    supabase(startArgs, { capture: true });
  }
}

console.log('Starting local Supabase for release E2E tests...');
await startSupabase();
const local = parseEnv(supabase(['status', '-o', 'env'], { capture: true }));

if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(local.API_URL ?? '')) {
  throw new Error('Refusing E2E setup because Supabase API is not local.');
}
if (!/^postgresql:\/\/postgres:postgres@(127\.0\.0\.1|localhost):/.test(local.DB_URL ?? '')) {
  throw new Error('Refusing E2E schema push because DATABASE_URL is not local Supabase.');
}

const reuseLocalDatabase = !process.env.CI && process.env.LOCAL_E2E_REUSE_DATABASE === '1';
if (!freshRunner && !reuseLocalDatabase) {
  console.log('Resetting only the verified local Supabase database...');
  supabase(['db', 'reset', '--local', '--no-seed', '--yes']);
}

const env = {
  ...process.env,
  NODE_ENV: 'production',
  DATABASE_URL: local.DB_URL,
  SUPABASE_URL: local.API_URL,
  SUPABASE_ANON_KEY: local.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
  VITE_SUPABASE_URL: local.API_URL,
  VITE_SUPABASE_ANON_KEY: local.ANON_KEY,
  TEST_BASE_URL: 'http://127.0.0.1:5000',
  E2E_PRODUCTION_BUILD: '1',
};

const database = new pg.Client({ connectionString: local.DB_URL });
await database.connect();
try {
  console.log('Applied local migrations', await migrate(database));
  if ((await migrate(database)).length) throw new Error('Second migration pass was not a no-op.');
} finally {
  await database.end();
}

console.log('Waiting for local Supabase Auth to become healthy...');
await waitForLocalAuth(local.API_URL);

console.log('Building the app against the local Supabase test project...');
run(process.execPath, [process.env.npm_execpath, 'run', 'build'], { env });
console.log('Running Playwright release flows...');
npx(['--no-install', 'playwright', 'test', ...process.argv.slice(2)], { env });
