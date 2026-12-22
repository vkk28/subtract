import { assertSubtractIsolation } from './lib/isolation-guard.mjs';

const projectKey = process.env.SUBTRACT_TEST_PROJECT_KEY?.trim();
if (!projectKey) {
  console.error('BLOCKED: SUBTRACT_TEST_PROJECT_KEY is not set. Specify a disposable Jira test project.');
  process.exit(2);
}
const info = assertSubtractIsolation({ requireSite: true });
console.log(`Site guard passed: site=${info.site}, project=${projectKey}, appId=${info.appId}`);
console.log('Follow docs/TESTING.md §Clean-site verification checklist against this approved disposable project.');
