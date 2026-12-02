import {proofBrowserOptions} from './proof-browser.mjs';
// Browser regressions use local contract-read fixtures and capture unsigned call data.
import {checkRecovery} from './chamber-recovery-checks.mjs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const providerSource=`
import {Interface,getAddress,ZeroAddress,parseEther} from 'ethers';
import editionAbi from './sdk/EditionChamber.json';
const id=n=>getAddress('0x'+String(n).padStart(40,'0'));
export const account=id(10),series=id(1),token=id(4),budget=id(6);
const abi=new Interface([...editionAbi,'function editionVersion() view returns(uint256)','function claimTo(address)','function redeemTo(uint256,uint256,address)',
'function vaultOf(address) view returns(address)','function creatorBudget() view returns(address)','function chamber() view returns(address)',
'function dedicationBps() view returns(uint16)','function registry() view returns(address)','function legacyFactory() view returns(address)',
'function approve(address,uint256) returns(bool)','function budget() view returns(address)','function allowance(address,address) view returns(uint256)','function creatorCredit() view returns(uint256)',
'function snapshot() returns(uint16,uint256,uint256,uint256,uint256,uint256)','function setRewardRate(uint16)']);
export const provider={
 getBlockNumber:async()=>123,getCode:async()=>window.state.smart?'0x1234':'0x',
 getTransactionCount:async()=>window.outcome==='replaced'?2:0,
 getTransactionReceipt:async hash=>{
   const outcome=window.outcome;
   if(outcome==='error')throw Error('read failed');
   if(outcome==='delay')await new Promise(resolve=>{window.releaseCheck=resolve;});
   if(['pending','replaced'].includes(outcome))return null;
   const tx=JSON.parse(sessionStorage.getItem('sent')||'[]').find(tx=>tx.hash===hash);
   return {hash:outcome==='wrong-hash'?'0x'+'9'.repeat(64):hash,from:outcome==='wrong-sender'?id(9):tx?.from || account,to:outcome==='wrong-destination'?id(9):tx?.to,status:outcome==='reverted'?0:1};
 },
 getTransaction:async hash=>{
   const tx=JSON.parse(sessionStorage.getItem('sent')||'[]').find(tx=>tx.hash===hash);
   return tx && window.outcome!=='replaced'?{...tx,chainId:99901n}:null;
 },
 estimateGas:async()=>100000n,
 getSigner:async()=>provider,
 async call({to,data}){
   const s=window.state, method=abi.parseTransaction({data}).name;
   if(method==='budget' && s.failed)throw Error('unavailable');
   const values={creator:account,artwork:'https://example.org/art.png',symbol:'IRIS',cap:2,cost:1,redemptionBps:8000,
     editionVersion:s.version,redemptionPool:parseEther('1'),redemptionQuote:parseEther(s.quote??'0.5'),lifetimeMints:s.count,redeemed:s.closed?2:0,
     totalSupply:s.closed?0:s.count,balanceOf:to.toLowerCase()===token.toLowerCase()?10:s.closed?0:s.count,claimable:s.credit??1,
     tokenOfOwnerByIndex:1,allowance:s.allowance??1,ownerOf:window.account,vaultOf:to===id(3)&&s.voluntary?ZeroAddress:id(5),creatorBudget:budget,
     funder:s.voluntary?id(7):budget,isOpen:!s.closed,legacyFactory:id(8),chamber:series,dedicationBps:5000,registry:id(2),budget:budget,
     creatorCredit:4};
   if(method==='snapshot')return abi.encodeFunctionResult(method,[0,0,0,0,5,0]);
   if(method==='setRewardRate')return '0x';
   if(!Object.hasOwn(values,method))throw Error('unsupported '+method);
   return abi.encodeFunctionResult(method,[values[method]]);
 },
 async sendUncheckedTransaction({data,to}){
   if(window.decline)throw Error('Wallet declined');
   const {name,args}=abi.parseTransaction({data});
   window.writes.push({name,args:Array.from(args,x=>String(x))});
   const sent=JSON.parse(sessionStorage.getItem('sent')||'[]');
   const tx={hash:'0x'+String(sent.length+1).padStart(64,'0'),nonce:0,from:window.account,to};
   sent.push(tx);sessionStorage.setItem('sent',JSON.stringify(sent));return tx.hash;
 }
};
export const deployments=[];
`;
const sessionSource="export const ready=Promise.resolve(),sessionEvents=new EventTarget(),signedAddress=()=>window.account,walletChainId=()=>window.testChain ?? 99901n;";
const opts={bundle:true,write:false,format:'esm',plugins:[{name:'ui-fixtures',setup(b){
  b.onResolve({filter:/^\/app\/user-message\.js$/},()=>({path:process.cwd()+'/website/app/user-message.js'}));
  b.onResolve({filter:/(wallet-context|tokens\/chain|app\/session|launch\/logo)\.js$/},args=>({path:args.path,namespace:'fixtures'}));
  b.onLoad({filter:/.*/,namespace:'fixtures'},args=>({resolveDir:process.cwd(),contents:args.path.includes('tokens/chain')?providerSource:
    args.path.includes('wallet-context')?"import {provider,account} from './tokens/chain.js'; export const walletContext=async()=>{window.walletChecks=(window.walletChecks||0)+1;return {provider,account:window.account};};":
    args.path.includes('session')?sessionSource:'export const logoURL=x=>x;'}));
}}]};
const {outputFiles}=await build({...opts,stdin:{resolveDir:process.cwd(),contents:`
import {mountEdition} from './website/edition/panel.js';
import {budgetPanel} from './website/my-launches/budget.js';
import {account,series,token,budget} from './tokens/chain.js';
import {parseEther} from 'ethers';
window.account=window.state.recovery?'0x'+String(1).padStart(40,'0'):account;window.writes=[];
import {sessionEvents} from '/app/session.js';
window.setTestChain=n=>{window.testChain=BigInt(n);sessionEvents.dispatchEvent(new Event('chainchange'));};
window.switchTo=n=>{window.account='0x'+String(n).padStart(40,'0');sessionEvents.dispatchEvent(new Event('change'));};
window.outcome=window.state.recovery?'pending':'confirmed';
const binding={kind:1,chamber:series,registry:'0x0000000000000000000000000000000000000002',release:{factory:'0x0000000000000000000000000000000000000003'}};
mountEdition(document.querySelector('#holder'),token,binding);
const current={address:budget,cap:parseEther('1000'),rate:2500n,rewardRate:2000n,claimable:1n,queued:0n,spent:0n};
const fixed={dedicationBps:5000n,open:true,voluntary:false};
document.querySelector('#manage').append(budgetPanel(current,account,async()=>{},fixed,async()=>({current,funding:{...fixed,...window.routing}})));
`}});

const chrome=await chromium.launch(proofBrowserOptions());
try{
 const page=await chrome.newPage();page.setDefaultTimeout(5000);
 await page.route('http://edition.test/**',route=>route.fulfill(route.request().url().endsWith('/app.js')
   ?{contentType:'text/javascript',body:outputFiles[0].text}
   :{contentType:'text/html',body:'<main id="holder"></main><section id="manage"></section><script type="module" src="/app.js"></script>'}));
 const start=async params=>{
   await page.goto('about:blank');
   await page.addInitScript(state=>window.state=state,{version:1,count:1,smart:true,voluntary:false,closed:false,...params});
   await page.goto('http://edition.test/');await page.locator('#series:visible').waitFor();
 };
 await start({version:2});
 const destination='0x0000000000000000000000000000000000000011';
 await page.locator('#payout-recipient').fill(destination);
 await page.locator('#claim').click();await page.getByText(/Reward claim confirmed/).waitFor();
 await page.locator('#redeem').click();await page.getByText(/Redemption confirmed/).waitFor();
 assert.deepEqual(await page.evaluate(()=>writes.map(w=>[w.name,w.args.at(-1)])),[['claimTo',destination],['redeemTo',destination]]);
 await page.locator('#payout-recipient').fill('0x000000000000000000000000000000000000dEaD');
 await page.locator('#claim').click();await page.getByText(/Choose a HYPE payout wallet/).waitFor();
 await start({version:1,voluntary:true});
 assert(await page.locator('#payout-field').isHidden());
 assert.match(await page.locator('#wallet-support').innerText(),/must accept native HYPE/);
 assert.match(await page.locator('#funding-quote').innerText(),/whole available balance/);
 await start({version:1,voluntary:true,failed:true});
 assert.match(await page.locator('#routing').innerText(),/Funding source unavailable/);
 assert(await page.locator('#voluntary').isHidden());
 await start({version:1,voluntary:true,closed:true,count:2});
 assert.match(await page.locator('#routing').innerText(),/Series closed/);assert(await page.locator('#fund').isHidden());
 await start({count:0});
 assert.match(await page.locator('#routing').innerText(),/all Chamber funding goes to redemption/);
 await page.getByLabel('Creator fees for stakers (%)',{exact:true}).fill('75');
 await page.getByRole('button',{name:'Save reward share'}).click();
 await page.getByRole('button',{name:'Confirm fee routing'}).waitFor();
 assert.match(await page.locator('#manage').innerText(),/Chamber receives zero/);
 assert.equal(await page.evaluate(()=>writes.length),0);
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 assert(await page.getByRole('button',{name:'Confirm fee routing'}).isHidden());
 const manage=page.locator('#manage');
 await manage.getByRole('button',{name:'Save reward share',exact:true}).click();
 const checksBefore=await page.evaluate(()=>window.walletChecks??0);
 // The example amounts still match, but the funding source changed.
 await page.evaluate(()=>window.routing={sourceAddress:'0x0000000000000000000000000000000000000009'});
 await manage.getByRole('button',{name:'Confirm fee routing',exact:true}).click();
 await manage.getByText('Fee routing changed. Review the updated amounts.').waitFor();
 assert.equal(await page.evaluate(()=>window.walletChecks??0),checksBefore);
 await page.evaluate(()=>window.routing={open:false});
 await manage.getByRole('button',{name:'Confirm fee routing',exact:true}).click();
 await manage.getByText(/The Chamber is closed/).waitFor();
 assert.equal(await page.evaluate(()=>window.walletChecks??0),checksBefore);
 await manage.getByRole('button',{name:'Cancel',exact:true}).click();
 // Both normal entries use the same mounted Relics panel.
 const recoveryPage=await chrome.newPage();
 recoveryPage.setDefaultTimeout(5000);
 await recoveryPage.addInitScript(()=>{window.state={version:2,count:1,smart:true,recovery:true,allowance:Number(sessionStorage.getItem('allowance')??1)};});
 await recoveryPage.route('http://edition.test/**',route=>route.fulfill(route.request().url().endsWith('/app.js')
   ?{contentType:'text/javascript',body:outputFiles[0].text}
   :{contentType:'text/html',body:'<main id="holder"></main><section id="manage"></section><script type="module" src="/app.js"></script>'}));
 await checkRecovery(recoveryPage, {url:'http://edition.test/',actionName:'Claim HYPE',receiptSelector:'#receipt',confirmation:'Reward claim confirmed',panelSelector:'#holder'});

 // Old records have a sender but no timestamp. Recover on the sender's return.
 const legacyHash='0x'+'c'.repeat(64);
 await recoveryPage.evaluate(hash=>{
   const token='0x'+String(4).padStart(40,'0');
   sessionStorage.setItem('wellspring.edition.pending.'+token,JSON.stringify({hash,sender:window.account,label:'Reward claim',nonce:0}));
 },legacyHash);
 await recoveryPage.reload();
 const stop=recoveryPage.getByRole('button',{name:'Stop tracking',exact:true});
 await recoveryPage.getByRole('button',{name:'Check confirmation'}).waitFor();
 assert.equal(await recoveryPage.locator('#receipt a').innerText(),legacyHash);
 assert(await stop.isHidden());
 await recoveryPage.clock.fastForward(120000);
 await recoveryPage.reload();
 await recoveryPage.getByRole('button',{name:'Check confirmation'}).waitFor();
 assert(await stop.isHidden());
 await recoveryPage.clock.fastForward(60000);
 await stop.click();
 await recoveryPage.getByText(/Tracking stopped/).waitFor();

 await recoveryPage.evaluate(()=>{sessionStorage.setItem('allowance','0');});
 await recoveryPage.reload();
 await recoveryPage.getByRole('button',{name:/^Approve /}).click();
 await recoveryPage.evaluate(()=>{window.state.allowance=1;window.outcome='confirmed';});
 await recoveryPage.getByRole('button',{name:'Check confirmation'}).click();
 await recoveryPage.getByRole('button',{name:'Mint edition'}).waitFor();
 assert.deepEqual(await recoveryPage.evaluate(()=>writes.map(w=>w.name)),['approve']);
 await recoveryPage.getByRole('button',{name:'Mint edition'}).click();
 await recoveryPage.getByText('Edition mint confirmed.').waitFor();
 await recoveryPage.evaluate(()=>{window.state.credit=2;window.state.quote='0.7';});
 await recoveryPage.locator('#redeem').click();
 await recoveryPage.getByText('Redemption value changed. Review the updated amount.').waitFor();
 await recoveryPage.evaluate(()=>{window.state.credit=3;});
 await recoveryPage.locator('#claim').click();
 await recoveryPage.getByText('Rewards changed. Review the updated claim amount.').waitFor();
 assert.deepEqual(await recoveryPage.evaluate(()=>writes.map(w=>w.name)),['approve','mint']);
 console.log('Verified shared recovery cases, legacy Relics migration, approval then mint, and review of changed quotes.');
 console.log('Verified legacy and successor Edition UI, both payout calls, known sink, voluntary and unknown routing, closed and zero-holder states, and fee confirmation in Chrome.');
}finally{await chrome.close();}
