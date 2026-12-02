// PoolManager records liquidity changes at ticks. Native HYPE is currency0 and
// a token sell moves sqrtPrice upward. All quotes below exclude fees and gas.
const Q96 = 1n << 96n, Q192 = Q96 * Q96;
// At eight ticks the reciprocal square-root multiplier is (10000/10001)^4.
// Enclose each power between integer bounds at 256 fractional bits. Squaring
// both bounds yields the next power. Both must round to the same Q128 value.
const unit = 2n ** 128n;
const scale = unit ** 2n;
const ceilDiv = (a,b) => (a+b-1n)/b;
function boundaryMultipliers() {
  const numerator = scale * 10000n ** 4n;
  const denominator = 10001n ** 4n;
  let low = numerator/denominator, high = ceilDiv(numerator,denominator);
  const nearest = value => (value+unit/2n)/unit;
  const result = [];
  for (let width=8; width<=887200; width*=2) {
    if (nearest(low)!==nearest(high)) throw Error('Ambiguous boundary precision');
    result.push(nearest(low));
    low = low*low/scale;
    high = ceilDiv(high*high,scale);
  }
  return result;
}
const multipliers = boundaryMultipliers();
const boundaries = new Map();
export function sqrtAtBoundary(tick) {
  if (!Number.isInteger(tick) || Math.abs(tick)>887200 || tick%200!==0)
    throw Error('Unsupported tick');
  if (boundaries.has(tick)) return boundaries.get(tick);
  // Apply selected widths from smallest to largest, truncating at each step.
  let count = Math.abs(tick)/8, price = unit;
  for (const multiplier of multipliers) {
    if (count%2) price = price*multiplier/unit;
    count = Math.floor(count/2);
    if (!count) break;
  }
  if (tick>0) price = (scale-1n)/price;
  const result = ceilDiv(price,unit/Q96);
  boundaries.set(tick,result);
  return result;
}

export function newDepth() {return {sqrt:0n,tick:0,liquidity:0n,ticks:new Map()};}

export function applyPoolEvent(state,event) {
  if (event.name==='ModifyLiquidity') {
    const {tickLower,tickUpper,liquidityDelta}=event.args;
    const lower=Number(tickLower), upper=Number(tickUpper);
    for (const [tick,delta] of [[lower,liquidityDelta],[upper,-liquidityDelta]]) {
      const next=(state.ticks.get(tick)??0n)+delta;
      if (next) state.ticks.set(tick,next);
      else state.ticks.delete(tick);
    }
    if (lower<=state.tick && state.tick<upper) state.liquidity+=liquidityDelta;
  } else {
    state.sqrt=event.args.sqrtPriceX96;
    state.tick=Number(event.args.tick);
    if (event.name==='Swap') state.liquidity=event.args.liquidity;
  }
  if (state.liquidity<0n) throw Error('Incomplete pool history');
}

export function evaluateDepth(state,target) {
  const {sqrt,tick}=state;
  if (!sqrt) throw Error('Missing initial price');
  const amount=BigInt(target.sellWei)*sqrt*sqrt/Q192;
  if (!amount) return {met:false,reason:'size',out:0n};
  let remaining=amount, price=sqrt, liquidity=state.liquidity, out=0n;
  const nextTicks=[...state.ticks.keys()].filter(t=>t>tick).sort((a,b)=>a-b);
  for (const next of nextTicks) {
    const boundary=sqrtAtBoundary(next);
    if (boundary<price) throw Error('Invalid price range');
    const capacity=((boundary-price)*liquidity+Q96-1n)/Q96;
    const consumed=remaining<capacity?remaining:capacity;
    const end=consumed<capacity?price+consumed*Q96/liquidity:boundary;
    out+=liquidity*(end-price)*Q96/end/price;
    remaining-=consumed;
    if (!remaining) break;
    liquidity+=state.ticks.get(next);
    if (liquidity<0n) throw Error('Incomplete ranges');
    price=boundary;
  }
  if (remaining) return {met:false,reason:'depth',out};
  const fair=amount*Q192;
  const difference=fair-out*sqrt*sqrt;
  return {met:difference*10000n<fair*BigInt(target.impactBps),out,
    impactPercent:Number(difference*100000000n/fair)/1000000};
}

export function observe(tracker,quote,time) {
  tracker.quote=quote;
  if (quote.met) {
    tracker.since??=time;
    tracker.first??=time;
  } else tracker.since=null;
}

// Observe block closes, including a publication between two pool events.
// Edits get a fresh tracker and cannot inherit a previous target's streak.
export function advanceDepth(state,tracker,events,target,asOf) {
  const published=target.publishedAt;
  function startBefore(time) {
    if (!tracker.quote && state.sqrt && time>published) observe(tracker,evaluateDepth(state,target),published);
  }
  for (let i=0;i<events.length;) {
    const {blockNumber,time}=events[i];
    startBefore(time);
    do {applyPoolEvent(state,events[i++]);} while(i<events.length && events[i].blockNumber===blockNumber);
    if (time>=published) observe(tracker,evaluateDepth(state,target),time);
  }
  startBefore(asOf);
  if (!tracker.quote && asOf===published && state.sqrt) observe(tracker,evaluateDepth(state,target),asOf);
}
