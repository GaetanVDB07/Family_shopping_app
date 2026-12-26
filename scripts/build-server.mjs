import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

// An installed shell can outlive a deployment. Save every hashed chunk,
// including the lazy controls that have not been opened yet.
const offlineAssets = readdirSync('dist/public/assets')
  .filter(name => /\.(js|css)$/.test(name))
  .map(name => '/assets/' + name);
const worker = readFileSync('client/public/sw.js', 'utf8');
writeFileSync('dist/public/sw.js', worker.replace(
  'const OFFLINE_ASSETS = [];',
  `const OFFLINE_ASSETS = ${JSON.stringify(offlineAssets)};`,
));

await build({
  entryPoints: ['./server/index.ts'],
  bundle: true,
  platform: 'node',
  packages: 'external',
  format: 'esm',
  outfile: 'dist/index.js',
});
