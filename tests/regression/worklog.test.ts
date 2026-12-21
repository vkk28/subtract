import { expect, it } from 'vitest';
import { currentEffort } from '../../src/application/worklog-ledger';
import { createSqliteStore } from '../helpers/sqlite-store';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers';

it.each(['memory','sql'])('reconciles worklog revisions once per installation (%s)', async adapter => {
  const db = adapter === 'sql' ? createSqliteStore() : undefined;
  const h = await createLiveHarness({store: db?.store});
  const {config} = await seedLiveRoutine(h,'work','inst-1');
  const issueId = config.subjects[0]!.id;
  const log = {issueId,worklogId:'123',authorId:'user-north',startedAt:'2026-12-03T11:00:00Z',timeSpentSeconds:600,restricted:false};
  h.jira.worklogs.push(log,{...log,worklogId:'124',restricted:true},{...log,worklogId:'125',startedAt:'2026-10-10T10:00:00Z'});
  const call = (previewDigest?:string, reviewId='work') => h.service.importWorklogs(makeLiveCtx('inst-1','user-coord'),{
    commandId:'worklog',reviewId,mode:'LIVE',cycleKey:'2026-12-04',previewOnly:!previewDigest,previewDigest,mappings:[{issueId,phase:'RECURRING'}],
  });
  const preview = async (id='work') => {
    const result = await call(undefined,id);
    if (!result.ok) throw new Error(result.error.message);
    return result.data;
  };
  const first = await preview();
  expect(first).toMatchObject({minutes:10,restricted:1});
  log.timeSpentSeconds=1200;
  expect((await call(first.previewDigest)).ok).toBe(false);
  expect(await call((await preview()).previewDigest)).toMatchObject({ok:true,data:{imported:1}});
  expect(await preview()).toMatchObject({duplicates:1});
  await seedLiveRoutine(h,'other','inst-1','user-coord',{withReference:false});
  expect((await call((await preview('other')).previewDigest,'other')).ok).toBe(false);
  log.timeSpentSeconds=180;
  expect(await call((await preview()).previewDigest)).toMatchObject({ok:true,data:{corrected:1}});
  const history=()=>h.store.listEffortEntries('inst-1','work');
  expect(currentEffort(await history()).map(e=>e.minutes)).toEqual([3]);
  h.jira.worklogs.splice(0,1);
  expect(await call((await preview()).previewDigest)).toMatchObject({ok:true,data:{missing:1}});
  expect(await history()).toHaveLength(3);
  expect(currentEffort(await history())[0]).toMatchObject({minutes:0,evidenceQuality:'UNCONFIRMED'});
  db?.db.close();
});
