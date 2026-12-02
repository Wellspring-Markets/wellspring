// Run from the checkout root after npm run build:website.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import https from 'node:https';
import {mock} from 'node:test';
import {Interface, ZeroAddress, ZeroHash, id, toBeHex, toQuantity} from 'ethers';
import manifest from '../website/app/network.json' with {type:'json'};
import handler from '../website/api/markets.mjs';
import {launchAbi,vaultAbi} from '../sdk/index.mjs';
import {featuredAddress} from '../website/tokens/featured.js';
import {preview,withChamberBrowser} from './chamber-browser.mjs';

const old=manifest.previousFactories[0], active=manifest;
const head=active.block+100, manager=toBeHex(777,20);
const address=n=>toBeHex(160+n,20);
const tokenAt=n=>registered && n===1 ? featuredAddress : address(n);
const launch=new Interface(launchAbi), vault=new Interface(vaultAbi);
const batch=new Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])']);
const meta=new Interface(['function name() view returns(string)','function symbol() view returns(string)','function logo() view returns(string)',
  'function totalSupply() view returns(uint256)','function balanceOf(address) view returns(uint256)','function extsload(bytes32) view returns(bytes32)']);
let registered=false, featuredState='available', rangeLimited=false;
const offsets=[null,5,20,55,70,90,95,null,8,20,45,70,90,93];
const launches=offsets.map((offset,i)=>({n:i+1,origin:i<7?old:active,block:offset===null?null:active.block+offset,
  vault:toBeHex(210+i,20),poolId:id('directory pool '+i)}));
const launchRequests={server:[],browser:[]}, featureRequests={server:0,browser:0};
const events=[];
function externalResponse(url,source) {
  featureRequests[source]++;
  if(featuredState==='offline')return new Response(null,{status:503});
  if(new URL(url).pathname.endsWith('/candles'))return Response.json({candles:[]});
  return Response.json({address:featuredAddress,quote:{symbol:'HYPE'},price:10,supply:String(100n*10n**18n),
    launchBlock:featuredState==='no-block'?undefined:String(active.block+60),volume24h:String(9n*10n**18n),change24hPct:5});
}

function readCall({target,callData,allowFailure}) {
  target=target.toLowerCase();
  for(const abi of [launch,vault,meta]){
    const method=abi.getFunction(callData.slice(0,10));
    if(!method)continue;
    const [arg]=abi.decodeFunctionData(method,callData);
    let value;
    const factoryRows=launches.filter(row=>row.origin.factory.toLowerCase()===target);
    const row=launches.find(row=>row.vault===target || tokenAt(row.n)===target);
    switch(method.name){
      case 'vaultCount':value=factoryRows.length;break;
      case 'vaultAt':value=factoryRows[Number(arg)].vault;break;
      case 'token':value=tokenAt(row.n);break;
      case 'reserve':value=manager;break;
      case 'sequence':value=row.n;break;
      case 'manager':value=manager;break;
      case 'poolId':value=row.poolId;break;
      case 'name':case 'symbol':
        if(row.n===1){assert.ok(allowFailure);return [false,'0x'];}
        value=(method.name==='name'?'Market ':'M')+row.n;break;
      case 'logo':value='';break;
      case 'balanceOf':value=42n;break;
      case 'totalSupply':value=BigInt(row.n)*10n**18n;break;
      case 'extsload':value=toBeHex(2n**96n,32);break;
      default:throw Error('Unexpected fixture method '+method.name);
    }
    return [true,abi.encodeFunctionResult(method,[value])];
  }
  throw Error('Unknown fixture selector '+callData.slice(0,10));
}

function rpc(method,params,source) {
  if(method==='eth_chainId')return toQuantity(99901);
  if(method==='eth_blockNumber')return toQuantity(head);
  if(method==='eth_getBlockByNumber')return {
    number:toQuantity(head),hash:id('directory head'),parentHash:id('parent'),timestamp:toQuantity(Date.parse(old.timestamp)/1000+3600),
    nonce:'0x0000000000000000',difficulty:'0x0',gasLimit:'0x1000000',gasUsed:'0x1',miner:ZeroAddress,
    transactions:[],extraData:'0x',baseFeePerGas:'0x1',stateRoot:ZeroHash,receiptsRoot:ZeroHash,transactionsRoot:ZeroHash
  };
  if(method==='eth_call'){
    assert.equal(Number(params[1]),head);
    const [calls]=batch.decodeFunctionData('aggregate3',params[0].data);
    return batch.encodeFunctionResult('aggregate3',[calls.map(readCall)]);
  }
  if(method==='eth_getLogs'){
    const [filter]=params, factory=filter.address.toLowerCase();
    if(factory===manager)return [];
    assert.deepEqual(filter.topics,[launch.getEvent('Launched').topicHash]);
    const origin=[old,active].find(d=>d.factory.toLowerCase()===factory);
    assert.ok(origin,'empty factories must not be scanned');
    const from=Number(filter.fromBlock),to=Number(filter.toBlock);
    assert.ok(from>=origin.block && to<=head);
    launchRequests[source].push({factory,from,to});
    if(rangeLimited && origin===old)throw Error('block range limit');
    return launches.filter(row=>row.origin===origin && row.block!==null && row.block>=from && row.block<=to).map(row=>({
      ...launch.encodeEventLog('Launched',[manager,tokenAt(row.n),row.vault,row.poolId]),address:origin.factory,
      transactionHash:id('tx'+row.n),blockNumber:toQuantity(row.block),blockHash:id('b'+row.block),
      transactionIndex:toQuantity(row.n),logIndex:toQuantity(row.n),removed:false
    }));
  }
  throw Error('Unexpected RPC '+method);
}
function reply(call,source){
  try{return {jsonrpc:'2.0',id:call.id,result:rpc(call.method,call.params,source)};}
  catch(error){
    if(error.message!=='block range limit')events.push(error.message);
    return {jsonrpc:'2.0',id:call.id,error:{code:-32000,message:error.message}};
  }
}

const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const call=JSON.parse(Buffer.concat(chunks));
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(reply(call,'server')));return;
  }
  res.status=code=>{res.statusCode=code;return res;};
  res.json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
  await handler(req,res);
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const local='http://127.0.0.1:'+server.address().port;
const transport=mock.method(https,'request',(url,opts)=>{
  assert.equal(new URL(url).hostname,'rpc.elysium.kinetiq.xyz');return http.request(local+'/rpc',opts);
});
const realFetch=globalThis.fetch;
const montra=mock.method(globalThis,'fetch',(url,opts)=>{
  if(new URL(url).hostname==='api.montramarkets.xyz')return externalResponse(url,'server');
  assert.equal(new URL(url).origin,local);return realFetch(url,opts);
});
const expected=[7,14,6,13,5,12,0,4,11,3,10,9,2,8,1].map(n=>n?address(n):featuredAddress);
function withoutExternal(){return expected.filter(a=>a!==featuredAddress);}
async function api(expectedOrder){
  const response=await fetch(local+'/api/markets');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'public, max-age=5');
  const data=await response.json();
  assert.equal(data.block,head);assert.equal(data.count,expectedOrder.length);assert.ok(Number.isSafeInteger(data.asOf));
  assert.deepEqual(data.tokens.map(row=>row.address.toLowerCase()),expectedOrder);
  for(const row of data.tokens){
    assert.ok(Number.isSafeInteger(row.order));
    if(row.cycles!=null){
      assert.equal(typeof row.cycles,'string');assert.equal(typeof row.volume,'string');assert.equal(typeof row.held,'string');
      const fixture=launches.find(item=>tokenAt(item.n)===row.address.toLowerCase());
      assert.equal(row.order,rangeLimited && fixture.origin===old ? old.block : fixture.block??fixture.origin.block);
      if(fixture.n===1)assert.equal(row.symbol,'Token');
    }
  }
  return data;
}

async function prove(page){
  let serveApi=true, apiGate, historyGate, apiData, expectedApi=expected;
  await page.route('**/api/markets',async route=>{
    if(apiGate)await apiGate.promise;
    if(!serveApi)return route.fulfill({status:503});
    apiData=await api(expectedApi);await route.fulfill({json:apiData});
  });
  await page.route('**/market-snapshots/directory.json',route=>route.fulfill({status:404}));
  await page.route('https://api.montramarkets.xyz/**',async route=>{
    const response=externalResponse(route.request().url(),'browser');
    await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
  });
  await page.route('**/rpc.elysium.kinetiq.xyz/**',async route=>{
    const call=route.request().postDataJSON();
    if(historyGate && call.method==='eth_getLogs' && call.params[0].address.toLowerCase()!==manager)await historyGate.promise;
    await route.fulfill({json:reply(call,'browser'),headers:{'Access-Control-Allow-Origin':'*'}});
  });
  const directory=preview+'/tokens/';
  const links=page.locator('#tokens a.token');
  const addresses=()=>links.evaluateAll(rows=>rows.map(a=>{
    const url=new URL(a.href);return (url.searchParams.get('address')??url.pathname.split('/').pop()).toLowerCase();
  }));
  const refresh=page.locator('#refresh');
  async function selectSort(mode){
    const label={cap:'Market cap',new:'Newest',volume:'24h volume',change:'24h change'}[mode];
    await page.getByRole('combobox',{name:'Sort by'}).click();
    await page.getByRole('option',{name:label,exact:true}).click();
  }
  async function completed(expectedRows){
    await page.waitForFunction(()=>!document.querySelector('#refresh').disabled && !document.querySelector('#status').textContent);
    await selectSort('new');
    if(await page.locator('#older').isVisible())await page.locator('#older').click();
    assert.equal(await page.locator('#count').textContent(),expectedRows.length+' markets');
    assert.deepEqual(await addresses(),expectedRows);
  }
  async function sortOrders(){
    const result={};
    for(const mode of ['cap','volume','change']){
      await selectSort(mode);result[mode]=await addresses();
      assert.equal(result[mode][0],featuredAddress);
    }
    return result;
  }
  await page.goto(directory);await completed(expected);
  const otherSorts=await sortOrders();
  assert.equal(launchRequests.browser.length,0);
  assert.equal(launchRequests.server.length,2);
  assert.equal(apiData.tokens.find(row=>row.address===featuredAddress).order,active.block+60);

  serveApi=false;
  historyGate=Promise.withResolvers();
  await page.evaluate(()=>sessionStorage.clear());await page.reload({waitUntil:'domcontentloaded'});
  await links.nth(11).waitFor();
  assert.equal(await links.count(),12);
  assert.ok(await refresh.isDisabled(),'the first page renders before history resolves');
  historyGate.resolve();historyGate=null;
  await completed(expected);
  const browserHistoryRequests=launchRequests.browser.length;
  const byFactory=(a,b)=>a.factory.localeCompare(b.factory);
  assert.deepEqual(launchRequests.browser.toSorted(byFactory),launchRequests.server.toSorted(byFactory));
  assert.equal(browserHistoryRequests,2);
  assert.deepEqual(await sortOrders(),otherSorts);

  // An older, truncated saved snapshot can omit order entirely and still has its original count.
  const cacheKey='wellspring.public.v1.'+manifest.factory+'.directory';
  await page.evaluate(({cacheKey,head,first,second})=>sessionStorage.setItem(cacheKey,JSON.stringify({saved:Date.now(),data:{
    block:head-1,count:9,tokens:[{address:first,symbol:'OLD1'},{address:second,symbol:'OLD2'}]
  }})),{cacheKey,head,first:address(14),second:address(2)});
  apiGate=Promise.withResolvers();await page.reload({waitUntil:'domcontentloaded'});await links.nth(1).waitFor();
  await selectSort('new');assert.deepEqual(await addresses(),[address(14),address(2)]);
  assert.equal(await page.locator('#count').textContent(),'9 markets');
  apiGate.resolve();apiGate=null;await completed(expected);

  const cachedQuote=()=>page.evaluate(({cacheKey,featuredAddress})=>
    JSON.parse(sessionStorage.getItem(cacheKey)).data.tokens.find(t=>t.address.toLowerCase()===featuredAddress),
    {cacheKey,featuredAddress});
  let lastQuoteTime;
  const featuredCap=page.locator('#tokens tr').filter({has:page.locator('a[href*="montramarkets.xyz"]')}).locator('.market-cap');
  for(const state of ['no-block','offline']){
    featuredState=state;
    const ranked=[...withoutExternal(),featuredAddress];
    await refresh.click();await completed(ranked);
    const data=await api(ranked);
    assert.equal(data.tokens.at(-1).order,0);
    assert.equal(data.tokens.at(-1).address,featuredAddress);
    const row=await cachedQuote();
    assert.equal(row.order,0);
    assert.equal(await featuredCap.textContent(),'1K');
    if(state==='no-block')lastQuoteTime=row.quoteAsOf;
    else assert.equal(row.quoteAsOf,lastQuoteTime);
  }

  // The API also degrades to a static identity when Montra is down. Reloading must
  // keep the recent displayed quote, with its original age and the new zero rank.
  serveApi=true;expectedApi=[...withoutExternal(),featuredAddress];
  await page.reload();await completed(expectedApi);
  assert.equal((await cachedQuote()).quoteAsOf,lastQuoteTime);assert.equal(await featuredCap.textContent(),'1K');
  await page.evaluate(({cacheKey,featuredAddress})=>{
    const entry=JSON.parse(sessionStorage.getItem(cacheKey));
    entry.data.tokens.find(t=>t.address.toLowerCase()===featuredAddress).quoteAsOf=Date.now()-16*60000;
    sessionStorage.setItem(cacheKey,JSON.stringify(entry));
  },{cacheKey,featuredAddress});
  await page.reload();await completed(expectedApi);
  assert.equal(await featuredCap.textContent(),'—');
  assert.equal((await cachedQuote()).quoteAsOf,undefined);
  serveApi=false;

  featuredState='available';registered=true;
  const before={...featureRequests};
  const deduped=withoutExternal().map(a=>a===address(1)?featuredAddress:a);
  await refresh.click();await completed(deduped);await api(deduped);
  assert.deepEqual(featureRequests,before,'registered featured market does not contact external metadata');

  rangeLimited=true;
  const capped=[14,13,12,11,10,9,8,2,3,4,5,6,7,0].map(n=>n?address(n):featuredAddress);
  const start=launchRequests.browser.length;
  await refresh.click();await completed(capped);await api(capped);
  const cappedRequests=launchRequests.browser.slice(start).filter(r=>r.factory===old.factory.toLowerCase()).length;
  assert.equal(cappedRequests,15,'provider rejecting wide ranges has a finite per-factory scan');
  assert.deepEqual(events,[]);
  return {directoryOrderParity:true,scenarios:['handler','direct','progressive','legacy-cache','same-block ties','missing metadata',
    'featured fallback','cached quote expiry','registered featured','bounded history','other sort modes'],orderedAddresses:expected,count:expected.length,
    browserHistoryRequests,cappedRequests};
}
try{
  console.log(JSON.stringify(await withChamberBrowser({getWallet:()=>({address:manager}),sandboxConfig:manifest},prove)));
} finally {
  montra.mock.restore();transport.mock.restore();server.close();await once(server,'close');
}
