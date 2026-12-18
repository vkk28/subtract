import { execFileSync } from 'node:child_process';

const steps = [
  ['typecheck', ['run', 'typecheck']],
  ['lint', ['run', 'lint']],
  ['test (unit, contracts, integration)', ['test']],
  ['build + verify assets', ['run', 'build']],
  ['generate reduced manifest', ['run', 'manifest:reduced']],
  ['manifest check + forge lint', ['run', 'manifest:lint']],
  ['e2e (Playwright)', ['run', 'test:e2e']],
];

for (const [label, args] of steps) {
  console.log(`\n=== [verify] ${label} ===`);
  try {
    execFileSync('npm', args, { stdio: 'inherit' });
  } catch (err) {
    console.error(`\n[verify] FAILED at: ${label}`);
    process.exit(err.status || 1);
  }
}

console.log('\n=== [verify] ALL DETERMINISTIC LOCAL GATES PASSED ===');
