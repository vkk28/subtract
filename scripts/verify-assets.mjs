import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('static/review/dist');
const indexPath = path.join(distDir, 'index.html');

if (!fs.existsSync(indexPath)) {
  console.error(`Missing built UI entry: ${indexPath}`);
  process.exit(1);
}

const html = fs.readFileSync(indexPath, 'utf8');
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
const errors = [];

for (const ref of refs) {
  if (/^https?:\/\//i.test(ref) || ref.startsWith('//') || ref.startsWith('data:')) {
    errors.push(`External/non-bundled asset reference found: ${ref}`);
    continue;
  }
  if (ref.startsWith('/')) {
    errors.push(`Absolute asset path found (Forge Custom UI requires relative base './'): ${ref}`);
    continue;
  }
  const clean = ref.split('?')[0].split('#')[0];
  const full = path.resolve(distDir, clean);
  if (!fs.existsSync(full)) {
    errors.push(`Referenced asset does not exist: ${ref} -> ${full}`);
  }
}

for (const icon of ['icon.svg', 'agent-icon.svg']) {
  const p = path.join(distDir, icon);
  if (!fs.existsSync(p)) errors.push(`Missing public icon asset: ${p}`);
}

if (errors.length > 0) {
  console.error('Asset verification failed:');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(`Asset verification passed (${refs.length} relative refs verified in static/review/dist).`);
