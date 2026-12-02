import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Interface,ZeroHash,id} from 'ethers';
import {holderPayoutAbi,holderDeploymentData,holderPayoutAddress,payoutDeployer} from '../sdk/holder-contract.mjs';
import {creatorPayoutReceipt,feeClaimAbi,payoutLabels} from '../website/app/creator-payout-receipt.js';

const addr=n=>'0x'+String(n).padStart(40,'0');
const market={creator:addr(1),factory:addr(2),token:addr(3),vault:addr(4)};
const sidecar=holderPayoutAddress(market.factory,market.token,market.creator),source=addr(5),week=1600000;
const sideAbi=new Interface(holderPayoutAbi);
const hash=id('payout-transaction'),root=id('holder-tree');
function log(name,args,target=sidecar){
  const encoded=(target===sidecar?sideAbi:feeClaimAbi).encodeEventLog(name,args);
  return {address:target,...encoded};
}
function operation(method,args,logs,{target=sidecar,value=0n}={}){
  const pool={target:sidecar,feeSource:async({blockTag})=>{assert.equal(blockTag,29);return source;}};
  for(const field of ['factory','creator','vault','token'])pool[field]=async()=>market[field];
  const action={hash,label:payoutLabels[method],sender:market.creator,data:{method,args:args.map(String),target,value:String(value)}};
  const receipt={hash,from:market.creator,to:target,logs,status:1,blockNumber:29};
  const abi=target===sidecar?sideAbi:feeClaimAbi;
  const data=method==='deploy'?holderDeploymentData(market.factory,market.token,market.creator):abi.encodeFunctionData(method,args);
  const tx={hash,from:market.creator,to:target,value,data,chainId:99901n};
  const provider={getTransaction:async h=>{assert.equal(h,hash);return tx;}};
  return {tx,receipt,pool,action,verify:()=>creatorPayoutReceipt(provider,pool,market,receipt,action)};
}
test('every creator payout write matches the signed call and its contract-specific receipt',async()=>{
  const ops=[
    operation('deploy',[],[],{target:payoutDeployer}),
    operation('activate',[1250],[log('RateSet',[1250]),log('Activated',[700])]),
    operation('setRate',[3000],[log('RateSet',[3000])]),
    operation('sponsor',[],[log('Funded',[week,25])],{value:25n}),
    operation('publish',[week,root],[log('Published',[week,root])]),
    operation('rollover',[week],[log('Funded',[week+604800,50]),log('Rolled',[week,week+604800,50])]),
    operation('withdrawCreator',[market.creator],[log('CreatorWithdrawal',[market.creator,80])]),
    operation('claim',[sidecar],[log('FeesClaimed',[sidecar,5],source)],{target:source}),
    operation('collect',[sidecar,75],[log('Collected',[market.creator,sidecar,75],source)],{target:source}),
    operation('distribute',[],[],{target:source})
  ];
  for(const op of ops){
    await op.verify();
    op.receipt.status=0;op.receipt.logs=[];await op.verify();
    op.tx.data='0x';await assert.rejects(op.verify());
  }
});
test('wrong source, recipient, method arguments, value or event cannot settle a different intent',async()=>{
  const relabelled=operation('sponsor',[],[log('Funded',[week,25])],{value:25n});
  relabelled.action.label=payoutLabels.publish;await assert.rejects(relabelled.verify());
  const sourceMismatch=operation('distribute',[],[],{target:source});
  sourceMismatch.pool.feeSource=async()=>addr(9);await assert.rejects(sourceMismatch.verify());
  await assert.rejects(operation('collect',[market.creator,75],[],{target:source}).verify());
  await assert.rejects(operation('activate',[25],[log('RateSet',[25])]).verify());
  await assert.rejects(operation('sponsor',[],[log('Funded',[week,24])],{value:25n}).verify());
  const sponsor=operation('sponsor',[],[log('Funded',[week,25])],{value:25n});
  sponsor.tx.value=20n;await assert.rejects(sponsor.verify());
  await assert.rejects(operation('publish',[week,root],[log('Published',[week,ZeroHash])]).verify());
  await assert.rejects(operation('rollover',[week],[log('Rolled',[week,week+604800,50])]).verify());
  const deploy=operation('deploy',[],[],{target:payoutDeployer});
  deploy.pool.creator=async()=>addr(99);await assert.rejects(deploy.verify());
});
