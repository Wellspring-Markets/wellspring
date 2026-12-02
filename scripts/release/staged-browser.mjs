import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {proofBrowserOptions} from '../../test/proof-browser.mjs';

const root=path.resolve(process.argv[2]);
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    const file=path.join(root,url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname);
    assert(file.startsWith(root+path.sep));
    const body=await readFile(file);
    res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream'}).end(body);
  } catch {res.writeHead(404).end();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try {
  const base='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch(proofBrowserOptions());
  for (const [route,title,selector] of [['/launch/','Launch Chamber','#close-kit'],['/token/','Token details','h1'],['/my-launches/','My launches','h1']]) {
    const page=await browser.newPage();
    const errors=[];
    page.on('response',r=>{if (r.url().startsWith(base) && /\.(js|css|mjs)(\?|$)/.test(r.url()) && r.status()!==200) errors.push(r.url());});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    await page.goto(base+route);
    assert((await page.title()).includes(title));
    await page.locator(selector).first().waitFor({state:'attached'});
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Opened',route);
  }
} finally {await browser?.close();server.closeAllConnections();server.close();}
