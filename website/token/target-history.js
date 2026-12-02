import {toBeHex} from 'ethers';
import {call,provider,readBatch} from '../tokens/chain.js';
import {poolManager,priceSlot} from '../tokens/pool.js';
import {swaps,modify} from '../tokens/pool-math.js';
import {initialization} from '../tokens/market.js';
import {history} from './chart-data.js';
import {newDepth,advanceDepth} from './target-depth.js';

const decoders=new Map([initialization,swaps,modify].map(abi=>[abi.fragments[0].topicHash,abi]));
export function targetHistory(market) {
  let check;
  return async target=>{
    const head=await provider.getBlock('latest');
    const key=[target.revision,target.publishedAt,target.sellWei,target.impactBps].join('/');
    const reuse=check?.key===key && head.number>=check.number &&
      (head.number===check.number?head:await provider.getBlock(check.number))?.hash===check.hash;
    if (reuse && check.number===head.number) return check;
    const state=reuse?{...check.state,ticks:new Map(check.state.ticks)}:newDepth();
    const tracker=reuse?{...check.tracker}:{quote:null,since:null,first:null};
    const slot=priceSlot(market.poolId);
    const [logs,[slot0,active]]=await Promise.all([
      history(market.manager,[[...decoders.keys()],market.poolId],reuse?check.number+1:market.launchBlock,head.number),
      readBatch([slot,toBeHex(BigInt(slot)+3n,32)].map(s=>call(market.manager,poolManager,'extsload',[s])),head.number)
    ]);
    const events=logs.map(log=>{
      const event=decoders.get(log.topics[0]).parseLog(log);
      return {time:log.time,blockNumber:log.blockNumber,name:event.name,args:event.args};
    });
    if (!reuse && events[0]?.name!=='Initialize') throw Error('Missing pool initialization');
    advanceDepth(state,tracker,events,target,head.timestamp);
    let reconstructed=0n;
    for (const [tick,delta] of state.ticks) if (tick<=state.tick) reconstructed+=delta;
    const storedTick=Number(BigInt.asIntN(24,BigInt(slot0)>>160n));
    if (state.sqrt!==(BigInt(slot0)&((1n<<160n)-1n)) || state.tick!==storedTick ||
        state.liquidity!==BigInt(active) || reconstructed!==state.liquidity || (await provider.getBlock(head.number))?.hash!==head.hash) {
      check=null;
      throw Error('Pool history and snapshot differ');
    }
    check={key,state,tracker,number:head.number,hash:head.hash,time:head.timestamp};
    return check;
  };
}
