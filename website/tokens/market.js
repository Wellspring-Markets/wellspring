import { Interface } from 'ethers';
import { call, deployment, provider, readBatch } from './chain.js';
import { hypePrice, hypeVolume, poolManager, priceSlot, readLogs, swaps } from './pool.js';

export const initialization = new Interface(['event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)']);
const initTopic = initialization.getEvent('Initialize').topicHash;
const swapTopic = swaps.getEvent('Swap').topicHash;
const sqrtMask = (1n << 160n) - 1n;

// The window is (cutoff, snapshot]. Equal timestamps stay on the same side.
export async function baselineBlock(block) {
  const header = await provider.getBlock(block);
  const cutoff = header.timestamp - 86400;
  if (cutoff < Date.parse(deployment.timestamp) / 1000) return deployment.block - 1;
  let low = deployment.block, high = block;
  let lowTime = Date.parse(deployment.timestamp) / 1000, highTime = header.timestamp;
  // Elysium blocks are closely spaced. Use timestamps to jump near the cutoff,
  // then verify the exact boundary, including blocks with the same timestamp.
  let guesses = 0;
  while (low + 1 < high) {
    const estimate = guesses++ < 4 && highTime > lowTime
      ? low + (high - low) * (cutoff - lowTime) / (highTime - lowTime)
      : (low + high) / 2;
    const middle = Math.max(low + 1, Math.min(high - 1, Math.floor(estimate)));
    const time = (await provider.getBlock(middle)).timestamp;
    if (time <= cutoff) { low = middle; lowTime = time; }
    else { high = middle; highTime = time; }
  }
  return low;
}

async function pricesAt(pools, block) {
  if (!pools.length) return [];
  const calls = pools.map(p=>call(p.manager,poolManager,'extsload',[priceSlot(p.poolId)],true));
  const slots = await readBatch(calls,block);
  return slots.map(slot=>slot == null ? null : hypePrice(BigInt(slot) & sqrtMask));
}

async function activity(manager, pools, from, to) {
  const logs = await readLogs(manager,[[swapTopic,initTopic],pools.map(p=>p.poolId)],from,to);
  const markets = new Map(pools.map(p=>[p.poolId,{volume:0n,opening:null,samples:Array(64).fill(null),startBlock:from}]));
  for (const log of logs) {
    const market = markets.get(log.topics[1]);
    const block=Number(log.blockNumber);
    if (log.topics[0] === initTopic) {
      market.opening=hypePrice(initialization.parseLog(log).args.sqrtPriceX96);
      market.startBlock=block;
      market.samples[0]=market.opening;
    } else {
      const {amount0,sqrtPriceX96}=swaps.parseLog(log).args;
      market.volume+=hypeVolume(amount0);
      const bucket=Math.floor(63*(block-market.startBlock)/Math.max(1,to-market.startBlock));
      market.samples[Math.max(1,Math.min(63,bucket))]=hypePrice(sqrtPriceX96);
    }
  }
  return markets;
}

export async function loadMarkets(items, block, baseline) {
  const pools = items.filter(item=>item.manager && item.poolId);
  if (!pools.length) return;
  const groups = new Map();
  for (const p of pools) {
    if (!groups.has(p.manager)) groups.set(p.manager,[]);
    groups.get(p.manager).push(p);
  }
  const current = pricesAt(pools,block).catch(()=>[]);
  const previous = baseline.then(b=>b == null || b < deployment.block ? [] : pricesAt(pools,b)).catch(()=>[]);
  const trades = Array.from(groups, async ([manager,group])=>{
    const boundary = await baseline;
    if (boundary == null) return;
    const stats = await activity(manager,group,boundary+1,block);
    for (const item of group) Object.assign(item,stats.get(item.poolId));
  });
  const [now,then] = await Promise.all([current,previous,Promise.allSettled(trades)]);
  for (const [i,item] of pools.entries()) {
    item.price = now[i];
    const reference = item.opening ?? then[i];
    if (item.samples) {
      let last=reference || null;
      item.samples=item.samples.map(close => (last=close ?? last));
    }
    if (item.price && reference) item.change = (item.price / reference - 1) * 100;
  }
}
