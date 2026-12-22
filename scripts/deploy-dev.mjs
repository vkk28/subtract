import { execFileSync } from 'node:child_process';
import { assertSubtractIsolation } from './lib/isolation-guard.mjs';

const info = assertSubtractIsolation({ requireSite: true });
execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
execFileSync('forge', ['lint', '--non-interactive'], { stdio: 'inherit' });
execFileSync('forge', ['deploy', '--environment', 'development', '--non-interactive'], { stdio: 'inherit' });
console.log(`Deployed ${info.appId} to development. Install explicitly on ${info.site} using docs/INSTALL.md.`);
