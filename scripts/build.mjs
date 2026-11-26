// Bundles src/main.ts into dist/Code.js for Apps Script.
// Apps Script needs top-level named functions, so each export of src/main.ts
// gets a global wrapper that delegates to the bundle.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const entry = 'src/main.ts';
const exportsList = [...readFileSync(entry, 'utf8').matchAll(/^export function (\w+)/gm)].map((m) => m[1]);
if (!exportsList.length) throw new Error('No exported entry points found in src/main.ts');

mkdirSync('dist', { recursive: true });
const result = await build({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  globalName: 'GroupsBccMailer',
  target: 'es2019',
  write: false,
  legalComments: 'none',
});
const wrappers = exportsList.map((n) => `function ${n}(e) { return GroupsBccMailer.${n}(e); }`).join('\n');
writeFileSync('dist/Code.js', `${result.outputFiles[0].text}\n${wrappers}\n`);
copyFileSync('config/appsscript.json', 'dist/appsscript.json');
console.log(`Built dist/Code.js with entry points: ${exportsList.join(', ')}`);
