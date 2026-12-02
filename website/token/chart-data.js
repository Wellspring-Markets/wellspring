import { Interface } from 'ethers';
import { readLogs, swaps, hypePrice, hypeVolume } from '../tokens/pool.js';
import { initialization } from '../tokens/market.js';
import { provider, deployment, vault, factory } from '../tokens/chain.js';

const erc20 = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
// Use the RPC's log timestamps when available. Some clients only return a block hash.
const blockTimes = new Map();
async function timeOf(log) {
  if (log.blockTimestamp != null) return Number(log.blockTimestamp);
  if (!blockTimes.has(log.blockHash)) {
    blockTimes.set(log.blockHash, provider.getBlock(log.blockHash).then(block=>block.timestamp)
      .catch(error=>{blockTimes.delete(log.blockHash); throw error;}));
  }
  return blockTimes.get(log.blockHash);
}

export async function history(address, topics, from, to) {
  const logs=await readLogs(address,topics,from,to);
  const result=[];
  for (let i=0;i<logs.length;i+=16) {
    result.push(...await Promise.all(logs.slice(i,i+16).map(async log=>({
      ...log, blockNumber:Number(log.blockNumber), index:Number(log.logIndex), time:await timeOf(log)
    }))));
  }
  return result.sort(byOrder);
}
const byOrder=(a,b)=>a.blockNumber-b.blockNumber || a.index-b.index;

export async function launchPoint(address,block,origin=deployment) {
  const logs=await history(origin.factory,factory.encodeFilterTopics('Launched',[null,address]),origin.block,block);
  if (logs.length!==1) throw Error('Missing launch receipt');
  return logs[0];
}
export async function allCycles(address,total,from,block) {
  if (!total) return [];
  const logs=await history(address,vault.encodeFilterTopics('Cycle',[]),from,block);
  const cycles=logs.map(log=>({...log,args:vault.parseLog(log).args}));
  if (BigInt(cycles.length)!==total || cycles.some((c,i)=>c.args.sequence!==BigInt(i))) throw Error('Incomplete cycle history');
  return cycles;
}
export async function growthPoints({address,reserve,held,locked,launch,block,endTime,cycles}) {
  // A reserve can receive tokens directly as well as through a keeper refill.
  const [incoming,outgoing]=await Promise.all([ [null,reserve],[reserve] ].map(args=>
    history(address,erc20.encodeFilterTopics('Transfer',args),launch.blockNumber,block)));
  const transfers=new Map();
  for(const log of [...incoming,...outgoing]){
    const {from,to,value}=erc20.parseLog(log).args;
    const delta=(to===reserve?value:0n)-(from===reserve?value:0n);
    transfers.set(log.blockHash+':'+log.index,{...log,delta});
  }
  const events=[...transfers.values(),...cycles].sort(byOrder);
  let balance=held-[...transfers.values()].reduce((n,e)=>n+e.delta,0n);
  let liquidity=0n;
  const points=[{time:launch.time,balance,liquidity}];
  for(const event of events){
    if(event.args) liquidity+=event.args.liquidityAdded;
    else balance+=event.delta;
    points.push({time:event.time,balance,liquidity,cycle:event.args?event:null});
  }
  if(liquidity!==locked) throw Error('Position history differs from snapshot');
  points.push({time:endTime,balance:held,liquidity:locked});
  return points;
}
export async function pricePoints(manager,poolId,from,block) {
  const initTopic=initialization.getEvent('Initialize').topicHash;
  const logs=await history(manager,[[initTopic,swaps.getEvent('Swap').topicHash],poolId],from,block);
  const points=[];
  let before=null;
  for (const log of logs) {
    if (log.topics[0]===initTopic) {
      before=hypePrice(initialization.parseLog(log).args.sqrtPriceX96);
      continue;
    }
    const {sqrtPriceX96,amount0,amount1,sender}=swaps.parseLog(log).args;
    const price=hypePrice(sqrtPriceX96);
    points.push({time:log.time,before,price,volume:hypeVolume(amount0),
      isBuy:amount0<0n && amount1>0n,sender,transactionHash:log.transactionHash,index:log.index});
    before=price;
  }
  return points;
}
