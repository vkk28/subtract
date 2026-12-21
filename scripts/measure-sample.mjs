// Exercise only the built SUBTRACT sample, with a new ephemeral loopback port.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const dist = new URL('../static/review/dist/',import.meta.url);
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://127.0.0.1').pathname;
  const name = path==='/'?'index.html':path.slice(1);
  if (!/^(assets\/)?[\w.-]+\.(html|js|css|svg|png)$/.test(name)) return res.writeHead(404).end();
  try {
    const body = readFileSync(new URL(name,dist));
    const mime = {html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',png:'image/png'};
    res.writeHead(200,{'Content-Type':mime[name.split('.').at(-1)],'Cache-Control':'max-age=3600'}).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
try {
  for (const panel of [false,true]) for (let pair=1; pair<=3; pair++){
    const context=await browser.newContext();
    try {
      for (const load of ['cold','warm']){
        const page=await context.newPage();
        page.setDefaultTimeout(7000);
        const chunks=new Set();
        page.on('response', r=>{
          if (r.url().startsWith(origin+'/assets/') && r.url().endsWith('.js')) chunks.add(r.url().slice(origin.length+1));
        });
        const start=performance.now();
        await page.goto(origin+(panel?'/?surface=issuePanel':'/'));
        await (panel?page.getByRole('button',{name:'Open review',exact:true}):page.getByTestId('nav-decisions')).waitFor();
        const ready=Math.round(performance.now()-start);
        const sizes=()=>{
          const buffers=[...chunks].map(n=>readFileSync(new URL(n,dist)));
          return [buffers.reduce((sum,b)=>sum+b.length,0),buffers.reduce((sum,b)=>sum+gzipSync(b).length,0)];
        };
        const entry=sizes();
        let change=null;
        if (!panel) {
          await page.getByTestId('nav-decisions').click();
          const c=page.getByTestId('consequence');
          const add=c.getByRole('button',{name:/Add West check/});
          await add.waitFor();
          const before=performance.now();
          await add.click();
          await c.getByText(/Recovered by a check/).first().waitFor();
          change=Math.round(performance.now()-before);
        }
        console.log(JSON.stringify({panel,pair,load,ready,entry,change,total:sizes()}));
        await page.close();
      }
    } finally { await context.close(); }
  }
} finally { await browser.close(); server.close(); }
