// Run from the checkout root with node test/token-trade-history-browser.mjs.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {mock} from 'node:test';
import {once} from 'node:events';
import {resolve} from 'node:path';
import manifest from '../website/app/network.json' with {type:'json'};
import marketsHandler from '../website/api/markets.mjs';
import {Interface, ZeroAddress, ZeroHash, id, toBeHex, toQuantity} from 'ethers';
import {launchAbi, vaultAbi} from '../sdk/index.mjs';
import {swaps} from '../website/tokens/pool-math.js';
import {preview, withChamberBrowser} from './chamber-browser.mjs';

const [token,vault,manager,reserve,trader,otherManager]=[1,2,4,5,6,7].map(n=>toBeHex(n,20));
const origin=manifest.previousFactories.find(release=>release.feePolicyVersion===2);
const first=origin.block, factory=origin.factory.toLowerCase();
const ranges={browser:[],server:[]};
const poolId=id('history pool'), time=1800000000, price=2n**96n;
const launch=new Interface(launchAbi);
const batch=new Interface(['function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns((bool success,bytes returnData)[])']);
const asset=new Interface(['function name() view returns(string)','function symbol() view returns(string)',
  'function balanceOf(address) view returns(uint256)','function totalSupply() view returns(uint256)',
  'function extsload(bytes32) view returns(bytes32)','function logo() view returns(string)']);
const abis=[launch,new Interface(vaultAbi),asset];
const values={vaultOf:vault,name:'History fixture',symbol:'HIST',reserve,TARGET:40000000n*10n**18n,
  lockedLiquidity:0n,sequence:0,manager,poolId,logo:'',balanceOf:0n,extsload:toBeHex(price,32),totalSupply:10n**24n};
const config=manifest;
const common=id('common trade'), orphan=id('orphan trade'), replacement=id('replacement trade');
const firstWei=1000000000000000001n, oldWei=2000000000000000002n,newWei=3000000000000000003n;
const url=preview+'/token/?address='+token, dbName='wellspring.trades.v1.'+manifest.factory;
let height=first+2, replaced=false, offline=false, growthDown=false, swapsDown=false, headReads=0;
const blockHash=n=>id((replaced&&n>=first+2?'new':'old')+' block '+n);

function header(n) {
  return {number:toQuantity(n),hash:blockHash(n),parentHash:blockHash(n-1),timestamp:toQuantity(time+n),
    nonce:'0x0000000000000000',difficulty:'0x0',gasLimit:'0x1000000',gasUsed:'0x1',miner:ZeroAddress,
    transactions:[],extraData:'0x',baseFeePerGas:'0x1',stateRoot:ZeroHash,receiptsRoot:ZeroHash,transactionsRoot:ZeroHash};
}
function log(n,address,hash,encoded) {
  return {...encoded,address,transactionHash:hash,blockNumber:toQuantity(n),blockHash:blockHash(n),
    blockTimestamp:toQuantity(time+n),transactionIndex:'0x0',logIndex:'0x0',removed:false};
}
function swap(n,hash,wei,index=0,quote=price,buy=true) {
  const change=buy?-wei:wei;
  return {...log(n,values.manager,hash,swaps.encodeEventLog('Swap',[poolId,trader,change,-change,quote,1n,0,3000])),
    logIndex:toQuantity(index)};
}
let failedAnchor=null, changedClose=null, appendPair=false;
const pair=id('two swaps in one transaction'), fresh=id('other market trade');
const pairBuy=4000000000000000004n, pairSell=5000000000000000005n;
function rpcAnswer(method,params,source) {
  if(method==='eth_chainId')return toQuantity(99901);
  if(method==='eth_blockNumber')return toQuantity(height);
  if(method==='eth_getTransactionByHash')return null;
  if(method==='eth_getBlockByNumber'){
    if(params[0]==='latest'){headReads++;if(offline)throw Error('Fixture head offline');}
    if(params[0]!=='latest' && Number(params[0])===failedAnchor)throw Error('Fixture historical anchor unavailable');
    const result=header(params[0]==='latest'?height:Number(params[0]));
    return params[0]!=='latest' && Number(params[0])===changedClose?{...result,hash:id('changed close')}:result;
  }
  if(method==='eth_getLogs'){
    const [{address,fromBlock,toBlock}]=params;
    if(address===token && growthDown)throw Error('Fixture transfers unavailable');
    const lines=[];
    if(address.toLowerCase()===factory)
      lines.push(log(first,factory,id('launch'),launch.encodeEventLog('Launched',[trader,token,vault,poolId])));
    if(address===values.manager){
      ranges[source].push([Number(fromBlock),Number(toBlock)]);
      if(swapsDown)throw Error('Fixture swaps unavailable');
      if(values.manager===manager){
        lines.push(swap(first+1,common,firstWei),replaced?swap(first+3,replacement,newWei):swap(first+2,orphan,oldWei));
        if(appendPair)lines.push(swap(first+4,pair,pairSell,1,price*2n,false),swap(first+4,pair,pairBuy));
      }else lines.push(swap(first+2,fresh,newWei));
    }
    return lines.filter(line=>Number(line.blockNumber)>=Number(fromBlock) && Number(line.blockNumber)<=Number(toBlock));
  }
  if(method==='eth_call'){
    const calls=batch.decodeFunctionData('aggregate3',params[0].data)[0];
    const replies=calls.map(({target,callData,allowFailure})=>{
      for(const abi of abis){
        const fn=abi.getFunction(callData.slice(0,10));
        if(fn && Object.hasOwn(values,fn.name)){
          const value=fn.name==='vaultOf' && target.toLowerCase()!==factory?ZeroAddress:values[fn.name];
          return [true,abi.encodeFunctionResult(fn,[value])];
        }
      }
      if(allowFailure)return [false,'0x'];
      throw Error('Unexpected multicall '+callData.slice(0,10));
    });
    return batch.encodeFunctionResult('aggregate3',[replies]);
  }
  throw Error('Unexpected fixture RPC method '+method);
}

function rpcReply(call,source){
  try {return {jsonrpc:'2.0',id:call.id,result:rpcAnswer(call.method,call.params,source)};}
  catch(error){return {jsonrpc:'2.0',id:call.id,error:{code:-32000,message:error.message}};}
}

// Keep the rebuilt function's real provider, caches and HTTP entry point. Only
// its Elysium HTTPS transport is redirected to the same fixture Chrome reads.
const server=http.createServer(async(req,res)=>{
  if(req.url==='/rpc'){
    const data=[];for await(const chunk of req)data.push(chunk);
    const call=JSON.parse(Buffer.concat(data));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(Array.isArray(call)?call.map(c=>rpcReply(c,'server')):rpcReply(call,'server')));return;
  }
  res.status=code=>{res.statusCode=code;return res;};
  res.json=body=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body));};
  await marketsHandler(req,res);
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const local='http://127.0.0.1:'+server.address().port;
const redirect=mock.method(https,'request',(url,options)=>{
  assert.equal(new URL(url).hostname,'rpc.elysium.kinetiq.xyz');return http.request(local+'/rpc',options);
});
async function checkHistory(page){
  await page.route('**/token/app.js',route=>route.fulfill({path:resolve('website/token/app.js'),contentType:'text/javascript'}));
  await page.addInitScript(()=>{
    window.historyWrites=[];
    const original=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args){
      if(this.name==='checkpoints')this.transaction.addEventListener('complete',()=>historyWrites.push(value.hash));
      return original.call(this,value,...args);
    };
  });
  await page.route('**/rpc.elysium.kinetiq.xyz/**',async route=>{
    const call=route.request().postDataJSON();
    await route.fulfill({json:rpcReply(call,'browser'),headers:{'Access-Control-Allow-Origin':'*'}});
  });
  const delayed=Promise.withResolvers();
  const oldSeed={address:token,manager,poolId,vault,block:first,hash:blockHash(first),time:time+first,
    name:'Old snapshot',symbol:'OLD',points:[],cycles:[],supply:0,price:1,launchTime:time+first};
  await page.route('**/market-snapshots/**',async route=>{await delayed.promise;await route.fulfill({json:oldSeed});});
  const sync=page.locator('#history-sync'), feed=page.locator('#feed-rows');
  const receipts=()=>feed.locator('a[href*="/tx/"]').evaluateAll(links=>links.map(a=>a.href.split('/').at(-1)));
  const expectHead=hash=>page.waitForFunction(hash=>window.historyWrites.includes(hash),hash);
  const visiblePoll=()=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  async function stored(details=false){
    return page.evaluate(async({dbName,token,details})=>{
      const request=req=>new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
      const db=await request(indexedDB.open(dbName));
      try {
        const tx=db.transaction(['checkpoints','trades']);
        const [head,batches]=await Promise.all([request(tx.objectStore('checkpoints').get(token)),
          request(tx.objectStore('trades').getAll(IDBKeyRange.bound([token,0],[token,Number.MAX_SAFE_INTEGER])))]);
        if(details)return {...head,points:batches.flat().map(p=>({...p,volume:p.volume.toString()}))};
        return {block:head.block,hash:head.hash,trades:batches.flat().map(p=>[p.transactionHash,p.volume.toString()])};
      }finally{db.close();}
    },{dbName,token,details});
  }
  const scenarios=[];
  async function compare(label,expectedRange,expectedBrowser=expectedRange){
    const response=await fetch(local+'/api/markets?address='+token);
    assert.equal(response.status,200,label);
    assert.equal(response.headers.get('Cache-Control'),'public, max-age=5');
    const api=await response.json(),browser=await stored(true);
    assert.deepEqual(ranges.server.splice(0),expectedRange,label+' server ranges');
    assert.deepEqual(ranges.browser.splice(0),expectedBrowser,label+' browser ranges');
    assert.equal(api.address,token);
    for(const field of ['manager','poolId','vault','symbol','block','hash','time','launchTime','supply','price','cycles','points']){
      assert.deepEqual(api[field],browser[field],label+' '+field);
    }
    scenarios.push({label,block:api.block,points:api.points.length,range:expectedRange});
    return api;
  }
  async function refresh(){
    // The application provider coalesces identical JSON-RPC requests for 250ms.
    await new Promise(resolve=>setTimeout(resolve,300));
    await page.locator('#refresh').click();
    await page.waitForFunction(()=>!document.querySelector('#refresh').disabled);
  }
  const seedRequest=page.waitForRequest('**/market-snapshots/**');
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await seedRequest;
  await expectHead(blockHash(first+2));
  assert.deepEqual(await receipts(),[orphan,common]);
  const seedResponse=page.waitForResponse('**/market-snapshots/**');
  delayed.resolve();
  await (await seedResponse).finished();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.deepEqual(await receipts(),[orphan,common]);assert.equal(await sync.textContent(),'');
  assert.equal(await page.locator('#name').textContent(),'History fixture');

  await compare('cold launch',[[first,first+2]]);
  await compare('same hash warm hit',[]);
  height=first+3;
  await new Promise(resolve=>setTimeout(resolve,300));
  const beforeHidden=headReads;
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForTimeout(350);
  assert.equal(headReads,beforeHidden);
  await page.evaluate(()=>delete document.hidden);
  await visiblePoll();await expectHead(blockHash(first+3));
  await page.waitForTimeout(300);
  const unchanged=page.waitForResponse(response=>response.url().includes('rpc.elysium') &&
    response.request().postDataJSON()?.method==='eth_getBlockByNumber');
  await visiblePoll();await (await unchanged).finished();
  assert.equal(await page.evaluate(hash=>historyWrites.filter(v=>v===hash).length,blockHash(first+3)),1);
  assert.deepEqual((await stored()).trades,[[common,String(firstWei)],[orphan,String(oldWei)]]);

  await compare('verified empty block',[[first+3,first+3]]);
  replaced=true;
  await new Promise(resolve=>setTimeout(resolve,300));
  await visiblePoll();await expectHead(blockHash(first+3));
  assert.deepEqual(await receipts(),[replacement,common]);
  const canonical=await stored();
  assert.deepEqual(canonical,{block:first+3,hash:blockHash(first+3),trades:[[common,String(firstWei)],[replacement,String(newWei)]]});

  await compare('same-height replacement',[[first,first+3]]);
  offline=true;await page.reload();
  await sync.filter({hasText:'Showing saved trades'}).waitFor();
  assert.deepEqual(await receipts(),[replacement,common]);
  assert.deepEqual(await stored(),canonical);
  // A checkpoint from a different market cannot extend the current market even
  // when the stored block hash agrees. Replace its trades with an invalid batch.
  await page.evaluate(async({dbName,token,other,hash})=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(dbName);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    try {
      const tx=db.transaction(['checkpoints','trades'],'readwrite');
      const head=tx.objectStore('checkpoints').get(token);
      head.onsuccess=()=>{
        tx.objectStore('checkpoints').put({...head.result,manager:other},token);
        tx.objectStore('trades').delete(IDBKeyRange.bound([token,0],[token,Number.MAX_SAFE_INTEGER]));
        tx.objectStore('trades').put([{transactionHash:hash,sender:other,time:head.result.time,price:1,
          before:1,index:0,isBuy:true,volume:77n}],[token,head.result.block]);
      };
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error);});
    } finally {db.close();}
  },{dbName,token,other:reserve,hash:orphan});
  offline=false;await page.reload();await expectHead(blockHash(first+3));
  assert.deepEqual(await stored(),canonical);assert.deepEqual(await receipts(),[replacement,common]);

  growthDown=true;await refresh();
  assert.deepEqual(await receipts(),[replacement,common]);
  assert.match(await page.locator('#growth-status').textContent(),/unavailable/i);
  growthDown=false;swapsDown=true;height++;await refresh();
  assert.match(await sync.textContent(),/Showing saved trades/);
  assert.equal(await page.locator('#growth-plot').evaluate(el=>el.hidden),false);

  ranges.browser.length=0;
  swapsDown=false;appendPair=true;values.extsload=toBeHex(price*2n,32);
  await refresh();
  const appended=await compare('ordered append',[[first+4,first+4]]);
  assert.deepEqual(appended.points.slice(-2).map(p=>[p.transactionHash,p.index,p.volume,p.price,p.before,p.isBuy]),
    [[pair,0,String(pairBuy),1,1,true],[pair,1,String(pairSell),0.25,1,false]]);
  assert.equal(appended.price,0.25);

  // Both endpoints now read a different market at the same height.
  values.manager=otherManager;
  await refresh();const alternate=await compare('different market identity',[[first,first+4]]);
  assert.deepEqual(alternate.points.map(p=>p.transactionHash),[fresh]);

  failedAnchor=height;height++;
  await page.waitForTimeout(300);await visiblePoll();await expectHead(blockHash(height));
  await compare('unreadable prior anchor',[[first,height]]);
  failedAnchor=null;

  const verified=await stored();
  changedClose=++height;
  await refresh();
  assert.deepEqual(await stored(),verified);
  const withheld=await fetch(local+'/api/markets?address='+token);
  assert.equal(withheld.status,503);assert.equal(withheld.headers.get('Cache-Control'),'no-store');
  for(const caller of ['browser','server'])assert.deepEqual(ranges[caller].splice(0),[[height,height]]);
  changedClose=null;await refresh();
  await compare('retry after changed close',[[height,height]]);

  // Simulate the browser's blocked-open event on a cold load.
  swapsDown=false;
  await page.addInitScript(()=>{
    IDBFactory.prototype.open=function(){
      const request={};
      queueMicrotask(()=>request.onblocked?.());
      return request;
    };
  });
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#name').textContent==='History fixture' &&
    !document.querySelector('#refresh').disabled && document.querySelector('#feed-rows a[href*="/tx/"]'));
  assert.equal(await sync.textContent(),'');assert.deepEqual(await receipts(),[fresh]);
  console.log(JSON.stringify({scenarios,appendEconomics:appended.points.slice(-2).map(({transactionHash,index,isBuy,price,before,volume})=>({transactionHash,index,isBuy,price,before,volume})),changedClose:{handlerStatus:withheld.status,browserRetainedBlock:verified.block},fixture:'controlled token page RPC and Chrome IndexedDB',canonical,emptyBlockWrites:1,
    delayedSeed:'ignored after live',unavailableHead:'cached trades restored',blockedStorage:'live trades displayed',
    hiddenPollRequests:0,marketMismatch:'rebuilt from launch',chartFailures:'growth and trade failures tested separately'}));
}
try { await withChamberBrowser({getWallet:()=>({address:trader}),sandboxConfig:config},checkHistory); }
finally { redirect.mock.restore();server.close();await once(server,'close'); }
