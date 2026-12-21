import {test,expect,type BrowserContext} from '@playwright/test';
import {RESOLVER_COMMANDS,type ResolverCommand} from '@subtract/contracts';
import {createLiveHarness,makeLiveCtx,type LiveHarness} from '../integration/helpers.js';

// Only the host transport is simulated. Account identity stays outside the browser.
async function workspace(context:BrowserContext,h:LiveHarness,actor:string,start=true){
  const ctx=makeLiveCtx('subtract-browser',actor);
  await context.exposeBinding('invokeSubtract',async(_,cmd:ResolverCommand,payload:unknown)=>{
    if(!RESOLVER_COMMANDS.includes(cmd)) throw new Error('Unexpected command');
    const fn=h.service[cmd as keyof typeof h.service];
    if(typeof fn!=='function') throw new Error('No resolver for '+cmd);
    return Reflect.apply(fn,h.service,[ctx,payload]);
  });
  await context.route('**/src/bridge.ts*',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('async function loadForgeBridge() {',
      'async function loadForgeBridge() { return {view:{getContext:async()=>({moduleKey:"global"})},invoke:window.invokeSubtract};');
    await route.fulfill({response,body});
  });
  const page=await context.newPage();
  await page.goto('/?graph=off&confluence=off&rovo=off');
  if(start) await page.getByRole('button',{name:/Start a review/i}).first().click();
  return page;
}

test('shared backend isolates setup drafts across authenticated actors and restores on reload',async({browser,context})=>{
  const h=await createLiveHarness();
  const second=await browser.newContext();
  try {
    const lead=await workspace(context,h,'lead');
    await lead.locator('#s-title').fill('Quay renewals');
    await lead.getByRole('button',{name:'Save draft'}).click();
    await expect(lead.getByText(/Draft saved/)).toBeVisible();
    const restricted=await workspace(second,h,'restricted');
    await expect(restricted.locator('#s-title')).toBeVisible();
    await expect(restricted.getByText(/Quay renewals/)).toHaveCount(0);
    await lead.reload();
    await lead.getByRole('button',{name:/Start a review/i}).first().click();
    await lead.getByRole('button',{name:/Quay renewals/}).click();
    await expect(lead.locator('#s-title')).toHaveValue('Quay renewals');
  } finally {await second.close();}
});

test('three producers answer their own source questions after ordinary setup',async({browser,context})=>{
  test.setTimeout(60000);
  const h=await createLiveHarness({nowIso:'2026-11-04T10:00:00Z'});
  const groups=['Moss','Slate','Coral'];
  for(const name of ['Lead','Caller','Finance','Examiner','Reserve',...groups])
    h.jira.accounts.set('user-'+name,{displayName:name,active:true});
  groups.forEach((name,i)=>h.jira.addIssue({id:String(200+i),key:'OPS-'+(i+1),projectKey:'OPS',summary:name+' renewal',status:'Open',
    assigneeId:'user-'+name,labels:[],links:[],fields:{status:'Open',customfield_10051:name,duedate:'2026-11-13'}}));
  const lead=await workspace(context,h,'user-Lead');
  const pick=async(id:string,name:string)=>{
    await lead.locator('#'+id).fill(name);
    await lead.getByRole('option',{name,exact:true}).click({timeout:5000});
  };
  const next=()=>lead.getByRole('button',{name:'Next',exact:true}).click({timeout:4000});
  await lead.locator('#s-title').fill('Three renewal teams');
  await lead.locator('#o-label-0').fill('Renewal list');
  await lead.locator('#o-min-0').fill('30');
  await pick('o-rec-0','Caller');
  await pick('close-rec','Finance');
  await next();
  await lead.locator('#s-proj').selectOption('OPS');
  await lead.locator('#s-gfield').selectOption('customfield_10051');
  await lead.getByRole('button',{name:'Preview field values'}).click();
  await expect(lead.getByRole('cell',{name:'Moss'}).or(lead.getByRole('rowheader',{name:'Moss'}))).toBeVisible();
  for(const [i,name] of groups.entries()){
    await lead.getByRole('button',{name:'Add a group'}).click();
    await lead.locator('#g-l-'+i).fill(name);
    await lead.locator('#g-v-'+i).fill(name);
    await pick('g-o-'+i,name);
  }
  await pick('s-eval','Examiner');
  await pick('s-backup','Reserve');
  await next();
  await next();
  await lead.getByTestId('create-review-btn').click();
  await expect(lead.getByTestId('plan-current')).toContainText('3 h 30 min');
  for(const name of groups){
    const owner=await browser.newContext();
    try{
      const page=await workspace(owner,h,'user-'+name,false);
      await page.getByTestId('nav-decisions').click();
      const answer=page.getByRole('button',{name:name==='Slate'?'Only during this task':'Independent',exact:true});
      await expect(answer).toBeVisible();
      await answer.click();
      await expect(answer).toHaveCount(0);
    }finally{await owner.close();}
  }
  await lead.reload();
  await lead.getByTestId('nav-decisions').click();
  await expect(lead.getByTestId('plan-smallest')).toContainText('35 min');
  await expect(lead.getByTestId('horizon')).toContainText('4 h 55 min');
  await lead.getByRole('tab',{name:'What if'}).click();
  await lead.getByLabel('Assumption for slate').selectOption('INDEPENDENT');
  await expect(lead.getByRole('row',{name:/2026-11-27/})).toContainText('3 h 10 min');
  await expect(lead.getByRole('row',{name:/2026-11-06/})).toContainText('20 min');
  for(const group of groups) await lead.getByLabel('Assumption for '+group.toLowerCase()).selectOption('REQUIRES_STEP');
  await expect(lead.getByRole('row',{name:/2026-11-06/})).toContainText('55 min');
  await lead.getByRole('tab',{name:'Sources'}).click();
  await lead.locator('#cap-end').fill('2026-10-30');
  await lead.getByTestId('capture-btn').click();
  await expect(lead.getByTestId('capture-status')).toContainText('3 case(s) read');
  await expect(lead.getByTestId('capture-status')).toContainText('Complete.');

  // The Jira fixture changes independently. Only the ordinary Results controls touch the ledger.
  h.jira.worklogs.push({issueId:'200',worklogId:'901',authorId:'user-Moss',startedAt:'2026-10-29T10:00:00Z',timeSpentSeconds:420,restricted:false});
  await lead.getByTestId('nav-trials').click();
  await lead.getByRole('tab',{name:'Results'}).click();
  await lead.getByLabel('Occurrence',{exact:true}).fill('2026-10-30');
  await lead.getByText(/Import Jira worklogs for/).click();
  await lead.getByLabel('Issue for recurring').selectOption('200',{timeout:4000});
  await lead.getByRole('button',{name:'Preview import'}).click();
  await expect(lead.getByText(/7 min · restricted entries skipped/)).toBeVisible();
  await lead.getByRole('button',{name:'Import visible entries'}).click();
  await expect(lead.getByRole('cell',{name:'Jira worklog',exact:true})).toBeVisible();
  await expect(lead.getByTestId('verified-net')).toHaveText('Withheld');
});
