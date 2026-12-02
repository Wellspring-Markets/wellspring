import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {Contract,ZeroHash,parseEther} from 'ethers';
import {holderDeploymentData,holderPayoutAbi,payoutDeployer} from '../sdk/holder-contract.mjs';
import {preview,withChamberBrowser} from './chamber-browser.mjs';

// These two stages share a fork fixture. The harness restores its EVM snapshot
// after each stage, including all browser transactions and block clock changes.
const transactions={};
export async function checkCreatorHolderPayouts({stage,rpc,url,factory,token,vault,creator,holder,week,launchBlock,sidecar,distribution}){
  if(stage!=='opt-in' && stage!=='publish')return;
  let wallet=creator,submissions=0;
  const pool=new Contract(sidecar,holderPayoutAbi,rpc);
  const storageKey=['wellspring.creator-holder-payout-'+token.toLowerCase()+'.pending',99901,sidecar.toLowerCase(),creator.address.toLowerCase()].join('.');
  const browserWallet=()=>({
    address:wallet.address,signMessage:message=>wallet.signMessage(message),
    sendTransaction:request=>{submissions++;return wallet.sendTransaction(request);}
  });
  await withChamberBrowser({url,rpc,getWallet:browserWallet,sandboxConfig:{factory,block:launchBlock,previousFactories:[]}},async page=>{
    await page.goto(preview+'/my-launches/?payouts='+token.toLowerCase());
    const signIn=async()=>{await page.locator('#connect').click();await page.locator('#snapshot').filter({hasText:'Elysium block'}).waitFor();};
    await signIn();
    const panel=page.locator('article').filter({has:page.locator('h2 a[href*="'+token.toLowerCase()+'"]')}).locator('.payout-panel');
    const button=label=>panel.getByRole('button',{name:label,exact:true});
    const stored=()=>page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),storageKey);
    const switchTo=async next=>{
      wallet=next;await page.evaluate(a=>changeTestWallet([a]),next.address);
      if(next===creator)await signIn();
      else {await page.locator('#connect').waitFor();await page.locator('#connect').click();await page.getByText('No launches yet',{exact:true}).waitFor();}
    };
    const rpcRoute='**/rpc.elysium.kinetiq.xyz/**';

    async function recover(method,send,target,expectedData,value=0n){
      const before=submissions,nonce=await rpc.getTransactionCount(creator.address);
      await rpc.send('evm_setAutomine',[false]);
      try{
        // An eth_sendTransaction hash must become recoverable with the wallet's
        // own hash lookup stalled. The application's chain reader remains available.
        await page.evaluate(()=>{
          const request=ethereum.request.bind(ethereum);
          ethereum.request=req=>req.method==='eth_getTransactionByHash'?new Promise(()=>{}):request(req);
        });
        await send();
        const check=button('Check confirmation');
        await check.waitFor();
        const record=await stored(),hash=record.hash;
        assert.equal(record.data.method,method);
        assert.equal(record.sender,creator.address);
        const tx=await rpc.getTransaction(hash);
        assert.equal(tx.to,target);assert.equal(tx.from,creator.address);assert.equal(tx.data,expectedData);assert.equal(tx.value,value);
        assert.equal(submissions,before+1);
        await page.goto(preview+'/my-launches/');await check.click();
        await panel.getByText(record.label+' is waiting for confirmation.',{exact:true}).waitFor();
        assert.equal((await stored()).hash,hash);
        assert.equal(await rpc.getTransactionCount(creator.address,'pending'),nonce+1);
        if(method==='sponsor'){
          // Return a real mined response to the old creator view after switching wallets.
          let intercepted,release;
          const waiting=new Promise(resolve=>{intercepted=resolve});
          const held=new Promise(resolve=>{release=resolve});
          await page.route(rpcRoute,async route=>{
            const call=route.request().postDataJSON();
            if(call.method!=='eth_getTransactionReceipt' || call.params[0]!==hash)return route.fallback();
            intercepted();await held;return route.fallback();
          });
          await check.click();await waiting;
          await switchTo(holder);await rpc.send('evm_mine',[]);
          const response=page.waitForResponse(r=>r.request().postData()?.includes(hash) && r.request().postData()?.includes('eth_getTransactionReceipt'));
          release();await (await response).finished();await page.unroute(rpcRoute);
          assert.equal((await stored()).hash,hash);assert.equal(await page.getByText(hash,{exact:true}).count(),0);
          await switchTo(creator);
        }else if(method==='publish'){
          // Present different calldata for the original hash. A successful status,
          // matching sender/destination and genuine Published log are insufficient.
          await page.route(rpcRoute,async route=>{
            const call=route.request().postDataJSON();
            if(call.method!=='eth_getTransactionByHash' || call.params[0]!==hash)return route.fallback();
            const result=await rpc.send(call.method,call.params);
            return route.fulfill({json:{jsonrpc:'2.0',id:call.id,result:{...result,input:pool.interface.encodeFunctionData('publish',[week,ZeroHash])}},
              headers:{'Access-Control-Allow-Origin':'*'}});
          });
          await rpc.send('evm_mine',[]);
          await check.click();await panel.getByText(/Could not verify the transaction/).waitFor();
          assert.equal((await stored()).hash,hash);
          await page.unroute(rpcRoute);
        }else{
          await rpc.send('evm_mine',[]);
        }
        await panel.getByText(record.label+' confirmed.',{exact:true}).waitFor();
        assert.equal(await stored(),null);
        assert.equal(submissions,before+1);assert.equal(await rpc.getTransactionCount(creator.address),nonce+1);
        const receipt=await rpc.getTransactionReceipt(hash);
        assert.equal(receipt.status,1);
        transactions[method]={hash,block:receipt.blockNumber,from:tx.from,to:tx.to,valueWei:String(tx.value),
          submissionCount:submissions-before,additionalSendsOnReload:submissions-before-1};
        return receipt;
      }finally{await rpc.send('evm_setAutomine',[true]);}
    }

    if(stage==='opt-in'){
      await recover('deploy',()=>button('Set up holder payouts').click(),payoutDeployer,holderDeploymentData(factory,token,creator.address));
      assert.equal(await pool.creator(),creator.address);assert.equal(await pool.vault(),vault);
      await recover('activate',()=>button('Enable holder payouts').click(),sidecar,pool.interface.encodeFunctionData('activate',[0]));
      const value=parseEther('0.04');
      const receipt=await recover('sponsor',async()=>{
        await panel.getByLabel('Add HYPE from your wallet').fill('0.04');
        await button('Fund this week').click();
      },sidecar,pool.interface.encodeFunctionData('sponsor'),value);
      const event=receipt.logs.map(log=>pool.interface.parseLog(log)).find(e=>e?.name==='Funded');
      assert.equal(event.args.amount,value);assert.equal((await pool.epochs(event.args.week)).funded,value);
      transactions.sponsor.fundedWeek=Number(event.args.week);
    }else{
      await button('Calculate week').click();
      await recover('publish',()=>button('Publish payouts').click(),sidecar,pool.interface.encodeFunctionData('publish',[week,distribution.root]));
      assert.equal((await pool.epochs(week)).root,distribution.root);
      await panel.getByText('Published. Eligible wallets can claim on the token page.').waitFor();
      Object.assign(transactions.publish,{week,root:distribution.root});
      await mkdir('out/recovery',{recursive:true});
      await writeFile('out/recovery/creator-holder-payouts.json',JSON.stringify({chainId:Number((await rpc.getNetwork()).chainId),
        factory,token,sidecar,creator:creator.address,week,root:distribution.root,transactions,lateReadIsolated:true,wrongCalldataRetained:true},null,2)+'\n');
    }
  });
}
