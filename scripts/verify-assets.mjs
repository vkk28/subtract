import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertSubtractIsolation } from './lib/isolation-guard.mjs';

assertSubtractIsolation();

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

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

for (const icon of ['subtract-logo.svg', 'subtract-mono.svg']) {
  const p = path.join(distDir, icon);
  if (!fs.existsSync(p)) errors.push(`Missing public icon asset: ${p}`);
}

const brandSvg = path.resolve('brand/subtract-logo.svg');
const publicSvg = path.resolve('static/review/public/subtract-logo.svg');
const distSvg = path.join(distDir, 'subtract-logo.svg');
const brandMono = path.resolve('brand/subtract-mono.svg');
const publicMono = path.resolve('static/review/public/subtract-mono.svg');
const distMono = path.join(distDir, 'subtract-mono.svg');
const brandPng = path.resolve('brand/subtract-512.png');
const assetsPng = path.resolve('assets/brand/subtract-logo.png');

const matchPairs = [
  [brandSvg, publicSvg, 'brand/subtract-logo.svg vs static/review/public/subtract-logo.svg'],
  [brandSvg, distSvg, 'brand/subtract-logo.svg vs static/review/dist/subtract-logo.svg'],
  [brandMono, publicMono, 'brand/subtract-mono.svg vs static/review/public/subtract-mono.svg'],
  [brandMono, distMono, 'brand/subtract-mono.svg vs static/review/dist/subtract-mono.svg'],
  [brandPng, assetsPng, 'brand/subtract-512.png vs assets/brand/subtract-logo.png'],
];

for (const [a, b, label] of matchPairs) {
  if (!fs.existsSync(a)) {
    errors.push(`Missing canonical brand asset: ${a}`);
  } else if (!fs.existsSync(b)) {
    errors.push(`Missing copied brand asset: ${b}`);
  } else if (sha256(a) !== sha256(b)) {
    errors.push(`Brand asset drift detected: ${label}`);
  }
}

if (fs.existsSync(brandSvg)) {
  const svgText = fs.readFileSync(brandSvg, 'utf8');
  for (const hex of ['#3946E9', '#23D5B1', '#FFFFFF']) {
    if (!svgText.toUpperCase().includes(hex)) {
      errors.push(`Master logo missing expected brand color ${hex}`);
    }
  }
  if (svgText.includes('m22 41') || svgText.includes('linearGradient')) {
    errors.push('Old stacked checkmark SVG detected instead of the Subtract minus mark.');
  }
}

if (errors.length > 0) {
  console.error('Asset verification failed:');
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(`Asset verification passed (${refs.length} relative refs + canonical Subtract brand hashes verified).`);
