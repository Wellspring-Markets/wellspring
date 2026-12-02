import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {Contract,ZeroAddress} from 'ethers';
import {holderPayoutAbi} from '../sdk/holder-contract.mjs';
import {checkCreatorHolderPayouts} from './creator-holder-payout-browser.mjs';
import {preview,withChamberBrowser} from './chamber-browser.mjs';

export async function checkHolderPayoutBrowser(context){
  const {stage,rpc,url,factory,token,holder,bob,week,launchBlock,sidecar,distribution}=context;
  if(stage!=='claim')return checkCreatorHolderPayouts(context);
  const pool=new Contract(sidecar,holderPayoutAbi,rpc);
  const entry=distribution.entries.get(holder.address.toLowerCase());
  const nonce=await rpc.getTransactionCount(holder.address),before=await rpc.getBalance(bob.address);
  await withChamberBrowser({url,rpc,getWallet:()=>holder,sandboxConfig:{factory,block:launchBlock,previousFactories:[]}},async page=>{
    await page.goto(preview+'/token/?address='+token+'&view=payouts');
    const panel=page.locator('#payouts-view'),button=name=>panel.getByRole('button',{name,exact:true});
    await button('Sign in to check your payout').click();
    await button('Check my payout').click();
    const destination=panel.getByLabel('Send HYPE to');
    await destination.fill(ZeroAddress);
    await button('Claim holder payout').click();
    await panel.getByText('Enter a receiving wallet address.').waitFor();
    assert.equal(await rpc.getTransactionCount(holder.address,'pending'),nonce);
    await destination.fill(bob.address);
    await rpc.send('evm_setAutomine',[false]);
    try{
      await page.evaluate(()=>{
        const request=ethereum.request.bind(ethereum);
        ethereum.request=req=>req.method==='eth_getTransactionByHash'?new Promise(()=>{}):request(req);
      });
      await button('Claim holder payout').click();
      await button('Check confirmation').waitFor();
      const hash=await panel.locator('a[href*="/tx/"]').textContent();
      const tx=await rpc.getTransaction(hash),decoded=pool.interface.parseTransaction(tx);
      assert.equal(tx.to,sidecar);assert.equal(decoded.name,'claim');
      assert.deepEqual([decoded.args[0],decoded.args[1],Array.from(decoded.args[2]),decoded.args[3]],[BigInt(week),entry.amount,entry.proof,bob.address]);
      await page.reload();
      await button('Check confirmation').click();
      assert.equal(await panel.locator('a[href*="/tx/"]').textContent(),hash);
      assert.equal(await rpc.getTransactionCount(holder.address,'pending'),nonce+1);
      await rpc.send('evm_mine',[]);
      await panel.getByText(/Holder payout confirmed/).waitFor();
      await panel.getByText('Claimed by your wallet').waitFor();
      assert.equal(await rpc.getBalance(bob.address)-before,entry.amount);
      assert.equal(await pool.claimed(week,holder.address),true);
      const receipt=await rpc.getTransactionReceipt(hash);
      assert.equal(receipt.status,1);
      await mkdir('out/recovery',{recursive:true});
      await writeFile('out/recovery/holder-payout.json',JSON.stringify({chainId:99901,factory,token,week,pool:sidecar,holder:holder.address,
        destination:bob.address,amount:String(entry.amount),hash,block:receipt.blockNumber,submissionCount:1,additionalSendsOnReload:0},null,2)+'\n');
    }finally{await rpc.send('evm_setAutomine',[true]);}
  });
}
