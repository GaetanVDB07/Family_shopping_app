import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import pkg from '../package.json' with { type: 'json' };

// Inject hashed page dependencies into the worker only. Reordering needs a
// connection and should stay deferred until the shopper asks for it.
const offlineAssets = readdirSync('dist/public/assets')
  .filter(name => /\.(js|css)$/.test(name) && !/^(?:sortable-grocery-list|barcode-decoder)-/.test(name))
  .map(name => '/assets/' + name);
const worker = readFileSync('client/public/sw.js', 'utf8');
writeFileSync('dist/public/sw.js', worker.replace(
  'const OFFLINE_ASSETS = [];',
  `const OFFLINE_ASSETS = ${JSON.stringify(offlineAssets)};`,
));

// Load Drizzle and its schema adapter as one module instead of resolving
// the ORM's full ESM graph on every cold start. Keep pg and other packages external.
const bundled = new Set(['drizzle-orm', 'drizzle-zod']);
const { metafile } = await build({
  entryPoints: ['./server/index.ts'],
  bundle: true,
  platform: 'node',
  external: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter(name => !bundled.has(name)),
  metafile: true,
  format: 'esm',
  outfile: 'dist/index.js',
});

for (const { path, kind } of metafile.outputs['dist/index.js'].imports) {
  const name = path.split('/')[0];
  if (bundled.has(name) || (kind === 'import-statement' && Object.hasOwn(pkg.devDependencies, path))) {
    throw new Error(`Unexpected production server import: ${path}`);
  }
}
