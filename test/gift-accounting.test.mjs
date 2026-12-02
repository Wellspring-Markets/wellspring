import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {ContractFactory,JsonRpcProvider,Wallet,parseEther,ZeroHash} from 'ethers';
import {identityProof,walletProof} from '../sdk/gift-proof.mjs';
import {holderTree} from '../sdk/holder-distribution.mjs';

test('Gift custody, exact deadline and zero-weight weekly rollover on disposable local Anvil',async t=>{
  const proc=spawn('anvil',['--port','0','--host','127.0.0.1','--chain-id','99901','--hardfork','cancun'],{stdio:['ignore','pipe','inherit']});
  t.after(async()=>{if(proc.exitCode===null && proc.signalCode===null){const end=once(proc,'exit');proc.kill();await end;}});
  let startup='';
  const url=await new Promise((ok,fail)=>{
    proc.once('error',fail);proc.once('exit',code=>fail(Error('Anvil exited '+code)));
    proc.stdout.on('data',s=>{startup=(startup+s).slice(-5000);const m=startup.match(/Listening on (127\.0\.0\.1:\d+)/);if(m)ok('http://'+m[1]);});
  });
  const rpc=new JsonRpcProvider(url,99901,{cacheTimeout:-1,batchMaxCount:1});rpc.pollingInterval=30;t.after(()=>rpc.destroy());
  const [owner,artist,keeper,holder]=await rpc.listAccounts(), signer=Wallet.createRandom();
  async function deploy(name,args) {
    const abi=JSON.parse(await fs.readFile('sdk/'+name+'.json'));
    const factory=new ContractFactory(abi,'0x'+await fs.readFile('out/'+name+'.bin','utf8'),owner);
    return (await factory.deploy(...args)).waitForDeployment();
  }
  const verifier=await deploy('GiftVerifier',[owner.address,signer.address]);
  const sign=async data=>signer.signTypedData(data.domain,data.types,data.value);
  const head=async()=>(await rpc.getBlock('latest')).timestamp;
  const mine=async tx=>(await tx).wait();
  async function makeGift(){
    const identity={chainId:99901,verifier:verifier.target,handle:'original_name',accountId:1234,expires:(await head())+500,generation:1};
    const args=[owner.address,owner.address,owner.address,verifier.target,keeper.address,identity.accountId,identity.handle,identity.expires];
    const signature=await sign(identityProof(identity));
    await assert.rejects(deploy('GiftChamber',[...args.slice(0,6),'renamed',identity.expires,signature]));
    return deploy('GiftChamber',[...args,signature]);
  }
  const accepted=await makeGift(),expired=await makeGift();
  for(const g of [accepted,expired])await mine(g.deposit({value:parseEther('12')}));
  const terms={chainId:99901,chamber:accepted.target,accountId:1234,wallet:artist.address,nonce:0,expires:(await head())+550,generation:1};
  const designate=[artist.address,terms.expires,await sign(walletProof(terms))];
  await mine(accepted.connect(keeper).designate(...designate));
  await assert.rejects(accepted.designate.staticCall(...designate));
  await mine(accepted.deposit({value:parseEther('6')}));
  assert.equal(await accepted.credit(artist.address),parseEther('18'));
  await mine(accepted.connect(artist).withdraw(holder.address));assert.equal(await accepted.withdrawn(),parseEther('18'));
  const deadline=Number(await expired.deadline());
  await rpc.send('evm_setNextBlockTimestamp',[deadline]);await rpc.send('evm_mine',[]);
  const late={...terms,chamber:expired.target,expires:deadline+500};
  await assert.rejects(expired.designate.staticCall(artist.address,late.expires,await sign(walletProof(late))));
  await mine(expired.connect(holder).finalizeExpiry());await mine(expired.deposit({value:parseEther('6')}));
  const first=await expired.weekStart();
  await rpc.send('evm_setNextBlockTimestamp',[Number(first)+604800]);await rpc.send('evm_mine',[]);
  await assert.rejects(expired.settleWeek.staticCall(first,ZeroHash));
  await mine(expired.connect(keeper).settleWeek(first,ZeroHash));
  const next=await expired.weekStart();
  assert.equal((await expired.epochs(next)).funded,parseEther('18'));assert((await expired.epochs(first)).rolled);
  await assert.rejects(expired.connect(keeper).settleWeek.staticCall(first,ZeroHash));
  await rpc.send('evm_setNextBlockTimestamp',[Number(next)+604800]);await rpc.send('evm_mine',[]);
  const tree=holderTree(new Map([[holder.address.toLowerCase(),1n],[artist.address.toLowerCase(),2n]]),parseEther('18'),99901,expired.target,next);
  await mine(expired.connect(keeper).settleWeek(next,tree.root));
  for(const [who,expected] of [[holder,'6'],[artist,'12']]){
    const entry=tree.entries.get(who.address.toLowerCase());
    assert.equal(entry.amount,parseEther(expected));
    await mine(expired.connect(who).claim(next,entry.amount,entry.proof,who.address));
  }
  assert.equal(await expired.holderPaid(),parseEther('18'));assert.equal(await rpc.getBalance(expired.target),0n);
});
