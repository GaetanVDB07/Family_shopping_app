import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import path from 'node:path';

const capture = promisify(execFile);
// GitHub-hosted runners start with an empty Docker daemon. Local runs still reset their
// verified test database unless the caller explicitly opts into reuse.
const freshRunner = process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
// The experimental stack runtime stays confined to disposable runners. Keep the
// database, Auth, REST and Realtime ready before running application migrations.
const SUPABASE_CLI_VERSION = freshRunner ? '3.8.0' : '2.109.1';
const startArgs = freshRunner
  ? [
      'stack', 'start', '--runtime', 'docker', '--eager',
      '--exclude', 'storage,functions,studio,mail,analytics,pooler',
      '--output-format', 'json',
    ]
  : ['start'];

async function run(args, env = process.env) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', env });
  const [code, signal] = await once(child, 'close');
  if (code !== 0) throw new Error(`${args.join(' ')} failed (${signal ?? code}).`);
}

function npmCli(name) {
  const candidates = [
    process.env.npm_execpath
      ? path.join(path.dirname(process.env.npm_execpath), name)
      : null,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', name),
    path.join(path.dirname(path.dirname(process.execPath)), 'lib', 'node_modules', 'npm', 'bin', name),
  ].filter(Boolean);
  const cli = candidates.find((candidate) => existsSync(candidate));
  if (!cli) throw new Error(`Could not locate ${name}. Run this script through npm.`);
  return cli;
}

async function supabase(args, { inherit = false } = {}) {
  const workdir = process.env.LOCAL_E2E_WORKDIR;
  const env = freshRunner ? { ...process.env, SUPABASE_EXPERIMENTAL_STACK_ENABLED: '1' } : process.env;
  const command = [npmCli('npx-cli.js'), '--yes', `supabase@${SUPABASE_CLI_VERSION}`, ...args];
  if (workdir) command.push('--workdir', workdir);
  if (inherit) return run(command, env);
  try {
    const { stdout } = await capture(process.execPath, command, { env });
    return stdout;
  } catch (error) {
    // Supabase can print database credentials and service keys on stdout.
    const detail = error.stderr?.trim().slice(-4_000);
    throw new Error(`Supabase ${args.join(' ')} failed (${error.signal ?? error.code}).${detail ? `\n${detail}` : ''}`);
  }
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
  const start = performance.now();
  let output;
  try {
    output = await supabase(startArgs);
  } catch (error) {
    // Only retry on the disposable CI machine: clearing a failed start deletes its data.
    if (!freshRunner) throw error;
    console.log(`::warning::Local Supabase did not start; trying once more. See the log for the reason.\n${error.message}`);
    try {
      await supabase(['stack', 'destroy', '--yes']);
    } catch (stopError) {
      console.log(`Clearing the failed start also failed: ${stopError.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    output = await supabase(startArgs);
  }
  console.log(`Supabase CLI startup finished in ${Math.round(performance.now() - start)}ms.`);
  if (!freshRunner) return parseEnv(await supabase(['status', '-o', 'env']));
  // Stack start already returns credentials. Never include its output in errors.
  let stack;
  try {
    stack = JSON.parse(output);
  } catch {
    throw new Error('Invalid local Supabase stack response.');
  }
  if (stack?.runtime !== 'docker' || stack.lazy_services?.length !== 0) {
    throw new Error('Expected a Docker stack with all enabled services started.');
  }
  return stack.env ?? {};
}

async function waitForSetup(tasks) {
  const results = await Promise.allSettled(tasks);
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'Release environment setup failed.');
  return results.map(result => result.value);
}

function playwrightCli() {
  return fileURLToPath(import.meta.resolve('@playwright/test/cli'));
}

// install-deps only needs playwright-core. Install that single, locked package
// outside the project so npm ci can replace node_modules at the same time.
async function installSystemDependencies() {
  const start = performance.now();
  const { lockfileVersion, packages } = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const core = packages['node_modules/playwright-core'];
  if (!core?.integrity || core.version !== packages['node_modules/playwright'].dependencies['playwright-core']) {
    throw new Error('Expected a locked playwright-core matching the project Playwright version.');
  }
  const directory = await mkdtemp(path.join(tmpdir(), 'e2e-deps-'));
  try {
    const manifest = { devDependencies: { 'playwright-core': core.version } };
    const lock = { lockfileVersion, packages: { '': manifest, 'node_modules/playwright-core': core } };
    await writeFile(path.join(directory, 'package.json'), JSON.stringify(manifest));
    await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(lock));
    await run([npmCli('npm-cli.js'), 'ci', '--prefix', directory, '--ignore-scripts']);
    await run([path.join(directory, 'node_modules/playwright-core/cli.js'), 'install-deps', 'chromium']);
    console.log(`Chromium system dependencies finished in ${Math.round(performance.now() - start)}ms.`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function installBrowser() {
  const start = performance.now();
  console.log('Installing project dependencies with npm ci...');
  await run([npmCli('npm-cli.js'), 'ci']);
  const installed = performance.now();
  console.log(`npm ci finished in ${Math.round(installed - start)}ms.`);
  const playwright = playwrightCli();
  console.log('Installing Chromium headless shell...');
  await run([playwright, 'install', '--only-shell', 'chromium']);
  console.log(`Chromium headless shell finished in ${Math.round(performance.now() - installed)}ms.`);
  return playwright;
}

const installDependencies = freshRunner && process.env.E2E_INSTALL_DEPENDENCIES === '1';

// The production build needs the project modules and Supabase credentials.
// Chromium's OS packages can finish independently until the tests start.
async function prepareRelease() {
  const [playwright, local] = installDependencies
    ? await waitForSetup([installBrowser(), startSupabase()])
    : [playwrightCli(), await startSupabase()];
  const { default: pg } = await import('pg');
  const { migrate } = await import('./migrate.mjs');

  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(local.API_URL ?? '')) {
    throw new Error('Refusing E2E setup because Supabase API is not local.');
  }
  if (!/^postgresql:\/\/postgres:postgres@(127\.0\.0\.1|localhost):\d+\/postgres$/.test(local.DB_URL ?? '')) {
    throw new Error('Refusing E2E schema push because DATABASE_URL is not local Supabase.');
  }
  if (!local.ANON_KEY || !local.SERVICE_ROLE_KEY) {
    throw new Error('Missing local Supabase test keys.');
  }

  const reuseLocalDatabase = !process.env.CI && process.env.LOCAL_E2E_REUSE_DATABASE === '1';
  if (!freshRunner && !reuseLocalDatabase) {
    console.log('Resetting only the verified local Supabase database...');
    await supabase(['db', 'reset', '--local', '--no-seed', '--yes'], { inherit: true });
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
  await run([npmCli('npm-cli.js'), 'run', 'build'], env);
  return { playwright, env };
}

console.log('Starting local Supabase for release E2E tests...');
const { playwright, env } = installDependencies
  ? (await waitForSetup([prepareRelease(), installSystemDependencies()]))[0]
  : await prepareRelease();
console.log('Running Playwright release flows...');
await run([playwright, 'test', ...process.argv.slice(2)], env);
