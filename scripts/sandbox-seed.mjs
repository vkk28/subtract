/**
 * Optional sandbox helper: prints an explicit write preview before creating clearly
 * labeled current Jira test issues in a disposable project.
 * NEVER fabricates eight weeks of native history and NEVER alters real workflows.
 */
const projectKey = process.env.SUBTRACT_TEST_PROJECT_KEY?.trim();
const site = process.env.ATLASSIAN_TEST_SITE?.trim();
const allowlist = (process.env.ATLASSIAN_TEST_ALLOWLIST ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const confirm = process.argv.includes('--confirm');

const plannedIssues = [
  { summary: '[SUBTRACT-TEST] Maple (North)', region: 'north', duedate: '2026-12-10', labels: ['subtract-sandbox', 'region-north'] },
  { summary: '[SUBTRACT-TEST] Beacon (South)', region: 'south', duedate: '2026-12-14', labels: ['subtract-sandbox', 'region-south'] },
  { summary: '[SUBTRACT-TEST] Oak (East)', region: 'east', duedate: '2026-12-15', labels: ['subtract-sandbox', 'region-east'] },
  { summary: '[SUBTRACT-TEST] Harbor (West)', region: 'west', duedate: '2026-12-11', labels: ['subtract-sandbox', 'region-west'] },
  { summary: '[SUBTRACT-TEST] Willow (Central)', region: 'central', duedate: '2026-12-21', labels: ['subtract-sandbox', 'region-central'] },
];

console.log('=== SUBTRACT Sandbox Seed Preview ===');
console.log(`Target site: ${site || '(unset)'}`);
console.log(`Target project: ${projectKey || '(unset)'}`);
console.log(`Items to create (${plannedIssues.length}):`);
for (const item of plannedIssues) {
  console.log(`  - ${item.summary} | due=${item.duedate} | labels=${item.labels.join(',')}`);
}

if (!confirm) {
  console.log('\nDry run only. No Jira writes were performed.');
  console.log('Set ATLASSIAN_TEST_SITE, ATLASSIAN_TEST_ALLOWLIST, SUBTRACT_TEST_PROJECT_KEY, ATLASSIAN_EMAIL, ATLASSIAN_API_TOKEN and pass --confirm to execute.');
  process.exit(0);
}

if (!site || !projectKey || !allowlist.includes(site)) {
  console.error('BLOCKED: Site unset or outside ATLASSIAN_TEST_ALLOWLIST, or project key missing.');
  process.exit(2);
}
const email = process.env.ATLASSIAN_EMAIL?.trim();
const token = process.env.ATLASSIAN_API_TOKEN?.trim();
if (!email || !token) {
  console.error('BLOCKED: Set ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN in environment to create sandbox test issues.');
  process.exit(2);
}

const auth = Buffer.from(`${email}:${token}`).toString('base64');
for (const item of plannedIssues) {
  const resp = await fetch(`https://${site}/rest/api/3/issue`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { name: 'Task' },
        summary: item.summary,
        duedate: item.duedate,
        labels: item.labels,
      },
    }),
  });
  if (!resp.ok) {
    console.error(`Failed creating ${item.summary}: HTTP ${resp.status}`);
    process.exit(1);
  }
  const data = await resp.json();
  console.log(`Created ${data.key} (${item.summary})`);
}
