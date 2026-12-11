// sales-kit/content.json → the two copies that use it (edit content.json, never the generated parts):
//   server/Code.gs        the «const FU_CONTENT_ = …;» block at the end (seeds the sheet tabs)
//   sites/sales/content.js the demo mode and the call kit of the sales center
// Run: node sales-kit/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = JSON.stringify(JSON.parse(readFileSync(join(root, 'sales-kit/content.json'), 'utf8')), null, 2);
const head = '// GENERATED from sales-kit/content.json by sales-kit/build.mjs. Do not edit by hand.\n';
const codePath = join(root, 'server/Code.gs');
const code = readFileSync(codePath, 'utf8');
const at = code.indexOf('// GENERATED from sales-kit/content.json');
writeFileSync(codePath, (at >= 0 ? code.slice(0, at) : code + '\n') + head + 'const FU_CONTENT_ = ' + json + ';\n');
writeFileSync(join(root, 'sites/sales/content.js'), head + 'window.FU_CONTENT = ' + json + ';\n');
console.log('ok: server/Code.gs + sites/sales/content.js');
