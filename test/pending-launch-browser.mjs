// Chrome uses the built website, its normal wallet sign-in and a controlled EIP-1193/RPC transport.
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {Interface, Wallet, ZeroAddress, ZeroHash, getBytes, id, toQuantity} from 'ethers';
import {chromium} from 'playwright-core';
import {proofBrowserOptions} from './proof-browser.mjs';
import {network,launchAbi,montra} from '../sdk/index.mjs';
import registry from '../sdk/ChamberRegistry.json' with {type:'json'};
import v5 from '../sdk/WellspringV5.json' with {type:'json'};
import deployment from '../website/app/network.json' with {type:'json'};

const origin='http://pending-launch.localhost', studio=origin+'/launch/', classic=studio+'index.html';
const pad=new Interface(v5), registryAbi=new Interface(registry), launch=new Interface(launchAbi);
const launchpad=new Interface(montra.LaunchpadRegistry), market=new Interface(montra.LaunchFactory);
const addr=n=>'0x'+String(n).padStart(40,'0');
const chain=toQuantity(network.chainId), factory=deployment.factory;
const oldKey='wellspring.pending-launch.'+factory;
const sends=[], reads=[], wallets=[Wallet.createRandom(),Wallet.createRandom()];
let selected=0, hold, resume;
const records=new Map();
function makeRecord(from,kind){
  const hash=id('test-launch-'+records.size),token=addr(100+records.size);
  const record={hash,token,from,kind,state:'pending'};
  records.set(hash,record);return record;
}
function receipt(record){
  const {hash,token,from,kind}=record;
  const blockHash=id('block'), base={blockNumber:'0xa',blockHash,transactionIndex:'0x0',transactionHash:hash};
  const logs=[{...launch.encodeEventLog('Launched',[from,token,addr(7),ZeroHash]),...base,address:factory,logIndex:'0x0'}];
  if(kind)logs.push({...registryAbi.encodeEventLog('ChamberBound',[token,from,addr(8),kind,3000,addr(4),false]),...base,address:addr(6),logIndex:'0x1'});
  return {...base,from,to:factory,status:record.state==='reverted'?'0x0':'0x1',logs,gasUsed:'0x100',cumulativeGasUsed:'0x100',effectiveGasPrice:'0x1',type:'0x0',logsBloom:'0x'+'00'.repeat(256)};
}
function readCall({to,data}){
  let abi=pad;
  if(to.toLowerCase()===network.registry.toLowerCase())abi=launchpad;
  if(to.toLowerCase()===addr(3))abi=market;
  const {name,args}=abi.parseTransaction({data});
  let value;
  if(name==='getConfig'){
    value=[1,ZeroAddress,1,1,0,0,0,Number(args[0])===1?20000:30000,0,1000,500,0,0,ZeroAddress,true,0,0,0,true,true];
  }else if(name.startsWith('launch') && name!=='launchFee'){
    return abi.encodeFunctionResult(name,[addr(10),addr(7)]);
  }else{
    value=({configId:1,creatorConfigId:2,treasury:addr(1),chamberVersion:1,registry:addr(6),montra:addr(3),
      get:addr(3),FACTORY:id('FACTORY'),POOL_MANAGER:id('POOL_MANAGER'),LENS:id('LENS'),ROUTER:id('ROUTER'),launchFee:10n})[name];
  }
  assert.notEqual(value,undefined,name);
  return abi.encodeFunctionResult(name,[value]);
}
async function rpc({method,params=[]}){
  const [arg]=params;
  if(method==='eth_accounts'||method==='eth_requestAccounts')return [wallets[selected].address];
  if(method==='personal_sign')return wallets[selected].signMessage(getBytes(arg));
  if(method==='eth_chainId')return chain;
  if(method==='eth_blockNumber')return '0xa';
  if(method==='eth_estimateGas')return '0x30000';
  if(method==='eth_getCode')return '0x1234';
  if(method==='eth_call')return readCall(arg);
  if(method==='eth_sendTransaction'){
    assert.equal(arg.chainId,chain);assert.equal(arg.to,factory.toLowerCase());
    assert.equal(arg.from,wallets[selected].address.toLowerCase());
    const tx=pad.parseTransaction({data:arg.data});
    const kind=tx.name==='launchWithChamber'?Number(tx.args[1]):0;
    const record=makeRecord(arg.from,kind);sends.push(record);return record.hash;
  }
  if(method==='eth_getTransactionByHash'){
    reads.push(arg);
    // A wallet hash is available even if the provider cannot locate the transaction.
    return null;
  }
  if(method==='eth_getTransactionReceipt'){
    const record=records.get(arg);
    if(record?.hash===hold){
      hold=null;
      await new Promise(resolve=>{resume=resolve});
    }
    if(record?.state==='error')throw Error('Temporary receipt outage');
    return !record || record.state==='pending'?null:receipt(record);
  }
  throw Error('Unexpected RPC '+method);
}
const chrome=await chromium.launch(proofBrowserOptions());
try{
  const page=await chrome.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('walletRequest',rpc);
  await page.addInitScript(()=>{
    const listeners={};
    window.ethereum={request:req=>window.walletRequest(req),on:(name,cb)=>(listeners[name]??=[]).push(cb)};
    window.walletEvent=(...args)=>listeners.accountsChanged?.forEach(cb=>cb(args));
  });
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===new URL(network.rpc).origin){
      const data=req.postDataJSON();
      const answer=async call=>{
        try{return {jsonrpc:'2.0',id:call.id,result:await rpc(call)}}
        catch(error){return {jsonrpc:'2.0',id:call.id,error:{code:-32000,message:error.message}}}
      };
      return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:Array.isArray(data)?await Promise.all(data.map(answer)):await answer(data)});
    }
    if(url.origin!==origin)return route.abort();
    const file=url.pathname==='/launch/'?'chambers/index.html':url.pathname;
    try{
      const body=await readFile(path.join('website',file));
      const type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.webp':'image/webp','.svg':'image/svg+xml','.css':'text/css'}[path.extname(file)];
      await route.fulfill({body,contentType:type});
    }catch{await route.fulfill({status:404,body:''})}
  });
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const text=async(value)=>{
    try{await page.getByText(value,{exact:false}).first().waitFor()}catch(error){
      console.error('Launch state',await page.locator('#status,#wallet-status').allTextContents(),errors);throw error}
  };
  const signIn=()=>page.evaluate(async()=>{await (await import('/app/session.js')).signIn()});
  const choose=async n=>{
    selected=n;
    await page.evaluate(addr=>walletEvent(addr),wallets[n].address);
    await signIn();
  };
  // The source reader coalesces identical RPC calls for 250ms.
  const checkClassic=async()=>{await page.waitForTimeout(300);await page.locator('#submit').click()};
  const checkStudio=async()=>{await page.waitForTimeout(300);await page.locator('#authorize').click()};
  const isSaved=record=>page.evaluate(hash=>Object.keys(sessionStorage).some(k=>k.startsWith('wellspring.launch.pending.') && JSON.parse(sessionStorage[k]).hash===hash),record.hash);
  async function classicLaunch(){
    await page.locator('[name=tokenName]').fill('Classic test');await page.locator('[name=ticker]').fill('TEST');
    await checkClassic();await page.locator('#review:visible').waitFor();
    await checkClassic();await page.locator('#submit').filter({hasText:'Confirm in wallet'}).waitFor();
    await checkClassic();await page.locator('#status').filter({hasText:/Transaction 0x/}).waitFor();
  }
  await page.goto(studio);await signIn();
  const open=key=>page.locator('#checks [data-open="'+key+'"]').click();
  const done=()=>page.locator('#close-kit').click();
  await open('name');await page.locator('[data-field=name]').fill('Pending Iris');await page.locator('[data-field=symbol]').fill('IRIS');
  await page.locator('[data-field=logo]').fill('https://art.example/iris.webp');await done();
  await open('pair');await done();await open('vault');await done();
  await page.locator('[data-key=kind][data-value="1"]').click();
  await open('holders');await page.locator('[data-key=share][data-value=yes]').click();await done();
  await page.locator('#save').click();await checkStudio();await button('Confirm in wallet').waitFor();await checkStudio();
  await page.locator('#wallet-status').filter({hasText:/Transaction 0x/}).waitFor();const first=sends[0];
  assert.equal(first.kind,1);assert(await isSaved(first));assert.deepEqual(reads,[]);
  await page.goto(classic);await text(first.hash);
  first.state='error';await checkClassic();await text('Confirmation unavailable');
  first.state='pending';await checkClassic();await text('Check again for confirmation.');
  assert.equal(sends.length,1);

  // A's late mined response arrives only after B submits another launch.
  first.state='confirmed';hold=first.hash;await checkClassic();
  await new Promise((resolve,reject)=>{const start=Date.now();const poll=()=>resume?resolve():Date.now()-start>5000?reject(Error('receipt was not held')):setTimeout(poll,10);poll()});
  await page.evaluate(()=>walletEvent());
  assert.equal(await page.locator('#status').innerText(),'');
  await choose(1);await classicLaunch();
  await text('Transaction '+sends[1].hash);const second=sends[1];assert(await isSaved(second));
  const delayedResponse=page.waitForResponse(response=>response.request().postData()?.includes(first.hash));
  resume();await (await delayedResponse).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert(await isSaved(first));assert(await isSaved(second));
  assert.equal(await page.getByRole('heading',{name:'Token launched'}).count(),0);
  await choose(0);await text(first.hash);await checkClassic();
  await page.getByRole('link',{name:'Open Relics'}).waitFor();
  const setup=page.getByRole('link',{name:'Set up holder payouts'});
  assert.equal(await setup.getAttribute('href'),'/my-launches/?payouts='+first.token);
  assert.equal(await page.evaluate(token=>localStorage.getItem('wellspring.holder-intent.'+token),first.token),'2500');
  assert.equal(await isSaved(first),false);assert(await isSaved(second));
  await choose(1);await page.goto(studio);await text(second.hash);
  second.state='reverted';await checkStudio();await text('Launch reverted');assert.equal(await isSaved(second),false);
  assert.equal(sends.length,2);

  // Ownerless historical records require the original sender's chain evidence.
  const legacy=makeRecord(wallets[0].address,2);
  await page.evaluate(({key,record})=>{
    sessionStorage.setItem(key,record.hash);
    sessionStorage.setItem(key+'.holder-intent',JSON.stringify({hash:record.hash,account:record.from.toLowerCase(),bps:3700}));
  },{key:oldKey,record:legacy});
  await page.reload();await text('needs a sender check');
  await checkStudio();await text('Submitted. Check again for confirmation.');
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),oldKey),legacy.hash);
  legacy.state='confirmed';await checkStudio();await page.waitForFunction(()=>!document.querySelector('#checkout').open);
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),oldKey),legacy.hash);
  assert.equal(await page.evaluate(token=>localStorage.getItem('wellspring.holder-intent.'+token),legacy.token),null);
  await choose(0);await text(legacy.hash);
  await page.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key.startsWith('wellspring.holder-intent.'))throw Error('Local storage unavailable');
      return set.call(this,key,value);
    };
  });
  await checkStudio();await page.getByRole('link',{name:'Open Tithe'}).waitFor();
  await text('Enter 37%');assert.equal(await setup.getAttribute('href'),'/my-launches/?payouts='+legacy.token);
  assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),oldKey),null);
  assert.equal(sends.length,2);

  // A classic legacy hash has no preference sidecar. A failed removal should
  // still release the form after verifying the historical sender's revert.
  const bare=makeRecord(wallets[0].address,0);
  bare.state='reverted';
  await page.evaluate(({key,hash})=>sessionStorage.setItem(key,hash),{key:oldKey,hash:bare.hash});
  await page.goto(classic);await text('needs a sender check');
  await page.evaluate(key=>{
    const remove=Storage.prototype.removeItem;
    Storage.prototype.removeItem=function(k){if(k===key)throw Error('Removal blocked');return remove.call(this,k)};
  },oldKey);
  await checkClassic();await text('The transaction reverted.');
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),oldKey),bare.hash);
  await choose(1);await choose(0);
  assert.equal(await page.locator('#submit').innerText(),'Review launch →');
  // Reset the intentionally undeletable test fixture before checking a new launch.
  await page.goto(classic);await page.evaluate(key=>sessionStorage.removeItem(key),oldKey);
  await page.goto(classic);
  await page.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(key.startsWith('wellspring.launch.pending.'))throw Error('Session quota exceeded');
      return set.call(this,key,value);
    };
  });
  await classicLaunch();await text('Save the hash before reloading');const third=sends[2];
  assert.equal(await isSaved(third),false);third.state='confirmed';await checkClassic();
  await page.getByRole('heading',{name:'Token launched'}).waitFor();
  assert.equal(sends.length,3);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({browser:await chrome.version(),factory,chainId:network.chainId,transport:'Controlled EIP-1193 wallet and JSON-RPC in Chrome',launchSends:sends.length,
    sendsFromRecovery:0,studioToClassic:'Relics + 25% holder setup',classicToStudio:'reverted',delayedReader:'did not clear either wallet record',
    legacy:'sender verified on chain, Tithe link and 37% preference retained',storageFailures:'session hash remains checkable; local preference failure preserves the receipt'}));
}finally{await chrome.close()}
