import { readFileSync, writeFileSync } from 'node:fs';
import { transform } from 'esbuild';

const source = new URL('../shared/schema.ts', import.meta.url);
const target = new URL('../shared/schema.js', import.meta.url);
const { code } = await transform(readFileSync(source, 'utf8'), { loader: 'ts', target: 'esnext', format: 'esm' });
const generated = '// Generated from shared/schema.ts by node scripts/generate-runtime-schema.mjs\n' + code;
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== generated) {
    throw new Error('Runtime schema is stale. Run node scripts/generate-runtime-schema.mjs');
  }
} else {
  writeFileSync(target, generated);
}
