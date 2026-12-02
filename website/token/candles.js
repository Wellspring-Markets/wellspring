export function isVaultBuy(swap, vault) {
  return swap.isBuy && swap.sender.toLowerCase() === vault.toLowerCase();
}

// The caller supplies swaps and cycles in chain log order.
export function tagVaultBuys(swaps, cycles, vault) {
  const buysByTransaction = new Map();
  for (const swap of swaps) {
    if (!isVaultBuy(swap, vault)) continue;
    const hash = swap.transactionHash;
    if (!buysByTransaction.has(hash)) buysByTransaction.set(hash, []);
    buysByTransaction.get(hash).push(swap);
  }
  for (const cycle of cycles) {
    const buys = buysByTransaction.get(cycle.transactionHash);
    if (!buys) continue;
    let consumed = 0;
    while (consumed < buys.length && buys[consumed].index < cycle.index) {
      buys[consumed++].cycle = cycle;
    }
    buysByTransaction.set(cycle.transactionHash, buys.slice(consumed));
  }
}

export const candleTime=(time, interval)=>Math.floor(time / interval) * interval;

export function makeCandles(swaps, interval, vault) {
  const bars = [];
  for (const swap of swaps) {
    const time = candleTime(swap.time, interval);
    let bar = bars.at(-1);
    if (!bar || bar.time !== time) {
      const open = swap.before ?? swap.price;
      bar = {time, open, high:open, low:open, close:open, volume:0n, quoteVolume:0, breakdown:{}, cycles:new Map()};
      bars.push(bar);
    }
    bar.high = Math.max(bar.high, swap.price);
    bar.low = Math.min(bar.low, swap.price);
    bar.close = swap.price;
    bar.volume += swap.volume;
    bar.quoteVolume += swap.quoteVolume ?? 0;
    const vaultBuy=vault && isVaultBuy(swap,vault);
    const side=vaultBuy?'vaultBuy':swap.isBuy?'regularBuy':'sell';
    const segment=bar.breakdown[side]??={volume:0n,quoteVolume:0};
    segment.volume+=swap.volume;
    segment.quoteVolume+=swap.quoteVolume??0;
    if (vaultBuy) bar.vaultBuy=true;
    if (swap.cycle) bar.cycles.set(swap.cycle.args.sequence, swap.cycle);
  }
  return bars;
}

// The tracked price is the pool's post-swap price. During a quiet interval it
// carries forward with zero volume. Bound the extra slots for long-lived pools.
export function marketTimeline(candles, interval) {
  const points=[];
  let remaining=12000;
  for (const candle of candles) {
    const prior=points.at(-1);
    if (prior) {
      const gap=(candle.time-prior.time)/interval-1;
      const slots=Math.min(gap,120,remaining);
      for (let i=1;i<=slots;i++) {
        const time=prior.time+Math.ceil(i*gap/slots)*interval;
        points.push({time,open:prior.close,high:prior.close,low:prior.close,close:prior.close,volume:0n,idle:true});
      }
      remaining-=slots;
    }
    points.push(candle);
  }
  return points;
}
