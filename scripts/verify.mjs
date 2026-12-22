import { execFileSync } from 'node:child_process';
import { assertSubtractIsolation } from './lib/isolation-guard.mjs';

assertSubtractIsolation();

const steps = [
  ['isolation guard', ['run', 'guard:isolation']],
  ['typecheck', ['run', 'typecheck']],
  ['lint', ['run', 'lint']],
  ['test (unit, contracts, integration)', ['test']],
  ['build + verify assets', ['run', 'build']],
  ['generate reduced manifest', ['run', 'manifest:reduced']],
  ['manifest check (offline schema)', ['run', 'manifest:lint']],
  ['e2e (Playwright)', ['run', 'test:e2e']],
];
// Authenticated Forge validation only when explicitly requested (needs credentials and a registered app).
if (process.argv.includes('--forge')) steps.push(['forge lint (authenticated)', ['run', 'manifest:forge-lint']]);

for (const [label, args] of steps) {
  console.log(`\n=== [verify] ${label} ===`);
  try {
    execFileSync('npm', args, { stdio: 'inherit' });
  } catch (err) {
    console.error(`\n[verify] FAILED at: ${label}`);
    process.exit(err.status || 1);
  }
}

console.log(`\n=== [verify] ALL CREDENTIAL-FREE GATES PASSED${process.argv.includes('--forge') ? ' (including authenticated forge lint)' : '; authenticated forge lint was NOT run (use npm run verify:full)'} ===`);
