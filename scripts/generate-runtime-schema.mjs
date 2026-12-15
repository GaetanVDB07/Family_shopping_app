import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const source = new URL('../shared/schema.ts', import.meta.url);
const target = new URL('../shared/schema.js', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    newLine: ts.NewLineKind.LineFeed,
  },
});
const generated = '// Generated from shared/schema.ts by node scripts/generate-runtime-schema.mjs\n' + outputText;
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== generated) {
    throw new Error('Runtime schema is stale. Run node scripts/generate-runtime-schema.mjs');
  }
} else {
  writeFileSync(target, generated);
}
