import {Interface} from 'ethers';
import {deployments, factory, vault, token, readBatch, call} from '../tokens/chain.js';
import {readLogs, priceSlot, poolManager, positionBalances} from '../tokens/pool.js';

const splitVault = new Interface(['function splitter() view returns(address)']);
export const fees = new Interface([
  'function recipients() view returns(address[])',
  'function shares() view returns(uint16[])',
  'function owed(address) view returns(uint256)',
  'function collect(address,uint256) returns(uint256)'
]);

export async function launchesBy(account, block) {
  const topics = factory.encodeFilterTopics('Launched',[account]);
  const groups = await Promise.all(deployments.filter(d=>d.block<=block).map(async deployment=>{
    const logs = await readLogs(deployment.factory,topics,deployment.block,block);
    return logs.map(log=>{
      const {token:address,vault:vaultAddress,poolId} = factory.parseLog(log).args;
      return {address,vaultAddress,poolId,factory:deployment.factory,split:deployment.feePolicyVersion===2,budgets:deployment.budgetVersion===1,staking:deployment.stakingVersion===1,
        block:Number(log.blockNumber), index:Number(log.logIndex)};
    });
  }));
  return groups.flat().sort((a,b)=>b.block-a.block || b.index-a.index);
}

export async function creatorFees(item, account, block) {
  if (!item.split) return {mode:'vault'};
  const [splitter] = await readBatch([call(item.vaultAddress,splitVault,'splitter')],block);
  const [recipients,shares,owed] = await readBatch([
    call(splitter,fees,'recipients'),call(splitter,fees,'shares'),call(splitter,fees,'owed',[account])
  ],block);
  const index = recipients.findIndex(address=>address.toLowerCase()===account.toLowerCase());
  if (index<0) return {mode:'none'};
  const mode = index===0 ? (shares[0]===7200n?'combined':'treasury') : 'creator';
  return {mode,splitter,owed};
}

export async function vaultStats(item, block) {
  const [name,symbol,reserve,liquidity,cycles,manager] = await readBatch([
    call(item.address,token,'name',[],true),call(item.address,token,'symbol',[],true),
    ...['reserve','lockedLiquidity','sequence','manager'].map(m=>call(item.vaultAddress,vault,m))
  ],block);
  const [held,slot] = await readBatch([call(item.address,token,'balanceOf',[reserve],true),
    call(manager,poolManager,'extsload',[priceSlot(item.poolId)],true)],block);
  const principal = liquidity===0n ? [0n,0n] : slot && BigInt(slot) ? positionBalances(liquidity,slot) : null;
  return {name,symbol,held,principal,cycles};
}
