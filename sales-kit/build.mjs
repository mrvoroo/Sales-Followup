// Turns sales-kit/content.json into the two copies that use it:
//   backend/FollowupContent.gs  → seeds the sheet tabs (Apps Script cannot read JSON files)
//   sites/sales/content.js      → the demo mode and the call kit of the sales site
// Run: node sales-kit/build.mjs   (edit content.json, never the generated files)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const content = JSON.parse(readFileSync(join(root, 'sales-kit/content.json'), 'utf8'));
const json = JSON.stringify(content, null, 2);
const head = '// GENERATED from sales-kit/content.json by sales-kit/build.mjs. Do not edit by hand.\n';

writeFileSync(join(root, 'backend/FollowupContent.gs'), head + 'const FU_CONTENT_ = ' + json + ';\n');
mkdirSync(join(root, 'sites/sales'), { recursive: true });
writeFileSync(join(root, 'sites/sales/content.js'), head + 'window.FU_CONTENT = ' + json + ';\n');
console.log('ok: FollowupContent.gs + sites/sales/content.js');
