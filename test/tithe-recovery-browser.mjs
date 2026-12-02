import {proofBrowserOptions} from './proof-browser.mjs';
// Run with node test/tithe-recovery-browser.mjs. Only the wallet and chain reader are fixtures.
import {checkRecovery} from './chamber-recovery-checks.mjs';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle = await build({
  bundle:true, write:false, format:'esm',
  plugins:[{name:'panel-fixtures',setup(builder) {
    builder.onResolve({filter:/^\/app\/session\.js$/}, () => ({path:'session',namespace:'fixture'}));
    builder.onResolve({filter:/tokens\/chain\.js$/}, () => ({path:'chain',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'}, ({path}) => ({contents:path === 'chain'
      ? 'export const call = () => ({}), readBatch = async () => [0n, null, 1n];'
      : 'export const ready=Promise.resolve(), sessionEvents=new EventTarget(), signedAddress=()=>window.account,walletChainId=()=>window.testChain ?? 99901n;'}));
  }}],
  stdin:{resolveDir:process.cwd(), contents:`
    import {Interface,ZeroAddress} from 'ethers';
    import giftAbi from './sdk/GiftChamber.json';
    import {mountGiftPanel} from './website/token/gift-panel.js';
    import {sessionEvents} from '/app/session.js';
    const address = n=>'0x'+String(n).padStart(40,'0');
    const chamber=address(3), budget=address(4);
    window.switchTo = n => { window.account=address(n); sessionEvents.dispatchEvent(new Event('change')); };
    window.setTestChain=n=>{window.testChain=BigInt(n);sessionEvents.dispatchEvent(new Event('chainchange'));};
    switchTo(1);
    const abi = new Interface([...giftAbi, 'function checkpoint()']);
    window.outcome='pending';
    const provider = {
      getBlock:async()=>({number:42,timestamp:1000}),
      getTransactionCount:async()=>window.outcome==='replaced'?2:0,
      getTransactionReceipt:async hash=>{
        const outcome=window.outcome;
        if(outcome==='error')throw Error('read failed');
        if(outcome==='delay')await new Promise(resolve=>{window.releaseCheck=resolve;});
        if(['pending','replaced'].includes(outcome))return null;
        const tx=JSON.parse(sessionStorage.getItem('sent')).find(tx=>tx.hash===hash);
        return {...tx,to:outcome==='wrong-destination'?address(9):budget,from:outcome==='wrong-sender'?address(9):tx.from,
          hash:outcome==='wrong-hash'?'0x'+'9'.repeat(64):hash,blockNumber:42,status:outcome==='reverted'?0:1};
      },
      getTransaction:async hash=>{
        const tx=JSON.parse(sessionStorage.getItem('sent')||'[]').find(tx=>tx.hash===hash);
        return tx && window.outcome!=='replaced'?{...tx,chainId:99901n}:null;
      },
      estimateGas:async()=>100000n,
      getSigner:async()=>provider,
      call:async({data})=>{
        const {name}=abi.parseTransaction({data});
        const values={launchHandle:'tester',accountId:1,deadline:2000,recipient:ZeroAddress,
          expired:false,pending:0,totalRecipientCredit:0,withdrawn:0,holderFunding:0,holderPaid:0,publisher:address(5),credit:0};
        return abi.encodeFunctionResult(name,name==='checkpoint'?[]:[values[name]]);
      },
      sendUncheckedTransaction:async({to})=>{
        window.walletPrompts=(window.walletPrompts??0)+1;
        if(window.holdPrompt)await new Promise(resolve=>{window.answerWallet=resolve;});
        if(window.decline)throw Error('Wallet declined');
        const sent=JSON.parse(sessionStorage.getItem('sent')||'[]');
        const tx={hash:'0x'+String(sent.length+1).padStart(64,'0'),from:window.account,to,nonce:0};
        sent.push(tx);sessionStorage.setItem('sent',JSON.stringify(sent));
        return tx.hash;
      }
    };
    let lifetime;
    window.remount=()=>{
      lifetime?.abort();lifetime=new AbortController();
      return mountGiftPanel(document.body,{provider,chamber,vault:address(6),dedicationBps:3000,funder:budget,
        walletContext:async()=>({provider,account:window.account}),signal:lifetime.signal}).ready;
    };
    await remount();
  `}
});
const browser = await chromium.launch(proofBrowserOptions());
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('http://chamber.test/**', route => route.fulfill(route.request().url().endsWith('/panel.js')
    ? {contentType:'text/javascript',body:bundle.outputFiles[0].text}
    : {contentType:'text/html',body:'<body><script type="module" src="/panel.js"></script></body>'}));
  await page.goto('http://chamber.test/');
  await page.evaluate(()=>window.holdPrompt=true);
  const book=page.getByRole('button',{name:'Book Tithe fees'});
  await book.click();
  await page.waitForFunction(()=>Boolean(window.answerWallet));
  await page.evaluate(()=>remount());
  await book.click();
  await page.getByText('A wallet request is already open.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>walletPrompts),1);
  await page.evaluate(()=>answerWallet());
  await page.getByRole('button',{name:'Check confirmation'}).waitFor();
  assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.sent).length),1);
  await page.evaluate(()=>sessionStorage.clear());
  await checkRecovery(page, {url:'http://chamber.test/', actionName:'Book Tithe fees',
    receiptSelector:'[data-receipt]', confirmation:'Confirmed on Elysium'});
  await page.getByText(/Confirmed · block 42 · .* UTC/).waitFor();
  // The pre-recovery chamber-wide receipt key is still readable.
  await page.evaluate(()=>{
    const receiptKey='wellspring.gift.receipt.'+'0x'+'3'.padStart(40,'0');
    const scoped=receiptKey+'.'+window.account;
    sessionStorage.setItem(receiptKey,sessionStorage.getItem(scoped));
    sessionStorage.removeItem(scoped);
  });
  await page.addInitScript(()=>Object.defineProperty(window,'outcome',{get:()=> 'confirmed',set:()=>{}}));
  await page.reload();
  await page.getByText(/Confirmed · block 42 · .* UTC/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Tithe browser recovery passed: reload, isolated wallets, stale read, three-minute stop, decline, RPC retry, replacement, revert, confirmation and legacy receipt.');
} finally { await browser.close(); }
