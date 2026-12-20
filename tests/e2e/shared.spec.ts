import {test,expect,type BrowserContext} from '@playwright/test';
import {RESOLVER_COMMANDS,type ResolverCommand} from '@subtract/contracts';
import {createLiveHarness,makeLiveCtx,type LiveHarness} from '../integration/helpers.js';

// Only the host transport is simulated. Account identity stays outside the browser.
async function workspace(context:BrowserContext,h:LiveHarness,actor:string){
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
  await page.getByRole('button',{name:/Start a review/i}).first().click();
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
